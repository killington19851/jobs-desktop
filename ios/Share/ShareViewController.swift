import UIKit
import UniformTypeIdentifiers

// "Jobs" in the Share menu (18 Dec 2026): photos, files (PDF, Word, Excel), a link or some text go into Jobs' message box,
// ready to say what to do with them. They wait in the app group's Inbox until the app opens and hands them to the chat.
final class ShareViewController: UIViewController {
    private let card = UIView(), label = UILabel(), button = UIButton(type: .system), close = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black.withAlphaComponent(0.25)
        card.backgroundColor = .systemBackground
        card.layer.cornerRadius = 20
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        label.text = "Adding to Jobs…"
        label.font = .preferredFont(forTextStyle: .headline)
        label.numberOfLines = 0
        label.textAlignment = .center

        var open = UIButton.Configuration.filled()
        open.title = "Open Jobs"
        open.cornerStyle = .capsule
        open.baseBackgroundColor = UIColor(red: Jobs.navy.r, green: Jobs.navy.g, blue: Jobs.navy.b, alpha: 1)
        button.configuration = open
        button.isHidden = true
        button.addTarget(self, action: #selector(openApp), for: .touchUpInside)

        close.setTitle("Done", for: .normal)
        close.addTarget(self, action: #selector(done), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [label, button, close])
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)
        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            card.widthAnchor.constraint(equalToConstant: 300),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 24),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
        ])
        Task { await collect() }
    }

    private func collect() async {
        guard let dir = Jobs.inbox else { return finish("Jobs couldn't take that. Open Jobs and add it there.", ok: false) }
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        var saved = 0, text = ""
        for item in items {
            for p in item.attachments ?? [] {
                if saved >= 5 { break }
                if p.hasItemConformingToTypeIdentifier(UTType.url.identifier), !p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
                   let u = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
                    text += (text.isEmpty ? "" : "\n") + u.absoluteString
                    continue
                }
                if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier), !p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
                   let t = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                    text += (text.isEmpty ? "" : "\n") + t
                    continue
                }
                let type = [UTType.image, .movie, .pdf, .data].first { p.hasItemConformingToTypeIdentifier($0.identifier) } ?? .data
                if let got = await file(from: p, type: type) {
                    let dest = dir.appendingPathComponent("\(Int(Date().timeIntervalSince1970 * 1000) + saved)-\(got.name)")
                    if (try? got.data.write(to: dest)) != nil { saved += 1 }
                }
            }
        }
        if !text.isEmpty { try? text.write(to: dir.appendingPathComponent("\(Int(Date().timeIntervalSince1970 * 1000))-shared.jobs-text"), atomically: true, encoding: .utf8) }
        if saved == 0 && text.isEmpty { return finish("Jobs couldn't read that. Photos, PDFs, Word, Excel, links and text work.", ok: false) }
        finish(saved > 1 ? "\(saved) files are ready in Jobs. Open Jobs and say what to do with them." : "Ready in Jobs. Open Jobs and say what to do with it.", ok: true)
    }

    private func file(from p: NSItemProvider, type: UTType) async -> (name: String, data: Data)? {
        await withCheckedContinuation { done in
            p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url, let d = try? Data(contentsOf: url), d.count <= 20_000_000 else { return done.resume(returning: nil) }
                var name = url.lastPathComponent
                if (name as NSString).pathExtension.lowercased() == "heic", let img = UIImage(data: d), let jpg = img.jpegData(compressionQuality: 0.85) {
                    name = (name as NSString).deletingPathExtension + ".jpg"   // Jobs reads JPEGs; iPhone photos are HEIC
                    return done.resume(returning: (name, jpg))
                }
                done.resume(returning: (name, d))
            }
        }
    }

    @MainActor private func finish(_ text: String, ok: Bool) {
        label.text = text
        button.isHidden = !ok
    }

    @objc private func openApp() {
        let url = URL(string: "jobs://share")!
        // A Share menu can't open its app directly, so ask the app object found along the responder chain. If that ever
        // stops working, nothing is lost: the files wait in the Inbox and the chat picks them up next time Jobs opens.
        let sel = NSSelectorFromString("openURL:options:completionHandler:")
        typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, (@convention(block) (Bool) -> Void)?) -> Void
        var r: UIResponder? = self
        while let next = r {
            if NSStringFromClass(type(of: next)).contains("UIApplication"), next.responds(to: sel) {
                unsafeBitCast(next.method(for: sel), to: Open.self)(next, sel, url as NSURL, NSDictionary(), nil)
                break
            }
            r = next.next
        }
        done()
    }

    @objc private func done() { extensionContext?.completeRequest(returningItems: nil) }
}
