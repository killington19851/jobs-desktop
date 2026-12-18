import Foundation
import Security

// Shared by the app, the Share menu and the widget (18 Dec 2026).
enum Jobs {
    static let site = URL(string: "https://xelyon.co.uk")!
    // ?app=1 marks the installed app; from=app-stores hides plans and payments, which Apple wants bought in the App Store.
    static let start = URL(string: "https://xelyon.co.uk/jobs?app=1&from=app-stores")!
    static let api = URL(string: "https://lqgixbkdqjeqedsybfks.supabase.co/functions/v1/xe-app")!
    static let group = "group.uk.co.xelyon.jobs"
    static let navy = (r: 0.082, g: 0.067, b: 0.180)

    // Things sent from the Share menu wait here until the app hands them to the chat.
    static var inbox: URL? {
        guard let box = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
        let dir = box.appendingPathComponent("Inbox", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }
}

// The signed-in person's Jobs sign-in, kept in the keychain so the widget can ask "what's waiting?".
// The page tells the app who is signed in; nothing else is stored.
enum SignIn {
    private static let service = "uk.co.xelyon.jobs.signin"
    private static var accessGroup: String? {
        guard let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String, !prefix.isEmpty else { return nil }
        return prefix + "uk.co.xelyon.jobs.shared"
    }
    private static func query() -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "token"]
        if let g = accessGroup { q[kSecAttrAccessGroup as String] = g }
        return q
    }
    static var token: String? {
        var q = query()
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func save(_ value: String) {
        clear()
        var q = query()
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(q as CFDictionary, nil)
    }
    static func clear() { SecItemDelete(query() as CFDictionary) }
}

// One call to Jobs (the same service the website uses).
func jobsCall(_ body: [String: Any]) async -> [String: Any]? {
    var req = URLRequest(url: Jobs.api)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "content-type")
    req.httpBody = try? JSONSerialization.data(withJSONObject: body)
    req.timeoutInterval = 20
    guard let (data, res) = try? await URLSession.shared.data(for: req), (res as? HTTPURLResponse)?.statusCode == 200 else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
}
