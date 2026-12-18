import UIKit
import WebKit
import SafariServices
import WidgetKit

// Jobs itself, in a web view, with a small bridge (window.webkit.messageHandlers.jobs) to the page:
//   page → app: signed_in {token, email}, signed_out, ready
//   app → page: a "jobs-native" event with push_token or share (see src/routes/jobs.tsx in screenshot-match)
final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    private var web: WKWebView!
    private var pageReady = false
    private var signedIn = false
    private let offline = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        let navy = UIColor(red: Jobs.navy.r, green: Jobs.navy.g, blue: Jobs.navy.b, alpha: 1)
        view.backgroundColor = .systemBackground

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()   // stay signed in between launches
        let bridge = WKUserContentController()
        bridge.add(WeakHandler(self), name: "jobs")
        config.userContentController = bridge
        config.applicationNameForUserAgent = "JobsApp/iOS"

        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.contentInsetAdjustmentBehavior = .automatic
        web.isOpaque = false
        web.backgroundColor = .systemBackground
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])

        let refresh = UIRefreshControl()
        refresh.tintColor = navy
        refresh.addTarget(self, action: #selector(reload(_:)), for: .valueChanged)
        web.scrollView.refreshControl = refresh

        offline.text = "Jobs can't connect right now.\nCheck your internet, then pull down to try again."
        offline.numberOfLines = 0
        offline.textAlignment = .center
        offline.font = .preferredFont(forTextStyle: .body)
        offline.textColor = .secondaryLabel
        offline.isHidden = true
        offline.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(offline)
        NSLayoutConstraint.activate([
            offline.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            offline.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            offline.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 32),
        ])

        web.load(URLRequest(url: Jobs.start))
    }

    @objc private func reload(_ sender: UIRefreshControl) {
        if web.url == nil { web.load(URLRequest(url: Jobs.start)) } else { web.reload() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { sender.endRefreshing() }
    }

    // MARK: the page talking to the app
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.host == Jobs.site.host,
              let m = message.body as? [String: Any], let type = m["type"] as? String else { return }
        switch type {
        case "signed_in":
            if let t = m["token"] as? String, !t.isEmpty, t.count < 400 {
                SignIn.save(t)
                signedIn = true
                (UIApplication.shared.delegate as? AppDelegate)?.askForNotifications()
                sendPushToken()
                WidgetCenter.shared.reloadAllTimelines()
            }
        case "signed_out":
            signedIn = false
            SignIn.clear()
            UIApplication.shared.applicationIconBadgeNumber = 0
            WidgetCenter.shared.reloadAllTimelines()
        case "ready":
            pageReady = true
            sendPushToken()
            deliverShared()
        default: break
        }
    }

    private func emit(_ detail: [String: Any]) {
        guard pageReady, let data = try? JSONSerialization.data(withJSONObject: detail), let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('jobs-native', { detail: \(json) }))")
    }

    func sendPushToken() {
        guard signedIn, let t = (UIApplication.shared.delegate as? AppDelegate)?.pushToken else { return }
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        emit(["type": "push_token", "token": t, "device": UIDevice.current.model, "sandbox": sandbox])
    }

    // Anything sent from the Share menu goes into the chat's message box (up to 5 files, 20 MB each).
    func deliverShared() {
        guard pageReady, let dir = Jobs.inbox,
              let names = try? FileManager.default.contentsOfDirectory(atPath: dir.path), !names.isEmpty else { return }
        var files: [[String: Any]] = []
        var text = ""
        for name in names.sorted() {
            let url = dir.appendingPathComponent(name)
            defer { try? FileManager.default.removeItem(at: url) }
            if name.hasSuffix(".jobs-text") {
                text += (try? String(contentsOf: url, encoding: .utf8)) ?? ""
                continue
            }
            guard files.count < 5, let d = try? Data(contentsOf: url), d.count <= 20_000_000 else { continue }
            let real = name.replacingOccurrences(of: #"^\d+-"#, with: "", options: .regularExpression)
            files.append(["name": real, "type": mime(real), "b64": d.base64EncodedString()])
        }
        if !files.isEmpty || !text.isEmpty { emit(["type": "share", "files": files, "text": text]) }
    }

    private func mime(_ name: String) -> String {
        switch (name as NSString).pathExtension.lowercased() {
        case "jpg", "jpeg": return "image/jpeg"
        case "png": return "image/png"
        case "heic": return "image/heic"
        case "gif": return "image/gif"
        case "webp": return "image/webp"
        case "pdf": return "application/pdf"
        case "txt": return "text/plain"
        case "csv": return "text/csv"
        case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        case "pptx": return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        case "mp4": return "video/mp4"
        case "mov": return "video/quicktime"
        case "m4a": return "audio/mp4"
        default: return "application/octet-stream"
        }
    }

    // MARK: opening places
    func open(path: String) {
        guard path.hasPrefix("/"), let u = URL(string: path, relativeTo: Jobs.site)?.absoluteURL else { return }
        if web == nil { loadViewIfNeeded() }
        web.load(URLRequest(url: u))
    }

    func handle(_ url: URL) {
        guard url.scheme == "jobs" else { return }
        if url.host == "share" { deliverShared() }
        if url.host == "open", let p = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "path" })?.value { open(path: p) }
    }

    // Our own site stays in the app; everything else (other sites, sign-in with other services, mail and phone links) opens outside it.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if action.shouldPerformDownload { return decisionHandler(.download) }
        let ours = url.host == Jobs.site.host || url.host == "www.xelyon.co.uk"
        if ["http", "https"].contains(url.scheme ?? "") {
            if ours || action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
            // Connecting Gmail, Xero and the rest: those sign-in pages refuse app web views, so they open in Safari.
            // The connection is saved to the account either way; coming back to Jobs shows it connected.
            if presentedViewController == nil { present(SFSafariViewController(url: url), animated: true) }
            return decisionHandler(.cancel)
        }
        if ["about", "blob", "data"].contains(url.scheme ?? "") { return decisionHandler(.allow) }
        UIApplication.shared.open(url)   // mailto:, tel:, sms:, maps
        decisionHandler(.cancel)
    }

    // Files Jobs made (Word, Excel, PDF): download, then the Share sheet to save or send them.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    private var saving: URL?
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        saving = dir.appendingPathComponent(suggestedFilename)
        completionHandler(saving)
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let f = saving else { return }
        let sheet = UIActivityViewController(activityItems: [f], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 40, width: 1, height: 1)
        present(sheet, animated: true)
    }

    // window.open (a page Jobs made, "Open in a new tab"): our site loads here, anything else in Safari.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if url.host == Jobs.site.host { webView.load(action.request) } else if ["http", "https"].contains(url.scheme ?? "") { present(SFSafariViewController(url: url), animated: true) }
        }
        return nil
    }

    // The page's own questions ("Delete this?") as real iPhone alerts.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
        present(a, animated: true)
    }

    // The camera and microphone, for the page's own photo and recording buttons.
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == Jobs.site.host ? .prompt : .deny)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { pageReady = false }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { offline.isHidden = true }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        offline.isHidden = false
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}

// WKUserContentController keeps its handler alive; this stops it keeping the screen alive too.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) { target?.userContentController(uc, didReceive: message) }
}
