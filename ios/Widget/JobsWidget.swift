import WidgetKit
import SwiftUI

// The Home Screen widget (18 Dec 2026): how many things are waiting for your yes, and the newest ones.
// Asks Jobs every 30 minutes, and straight away when the app opens, closes or gets a notification.
struct Waiting: TimelineEntry {
    let date: Date
    let signedIn: Bool
    let count: Int
    let items: [String]
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Waiting { Waiting(date: .now, signedIn: true, count: 2, items: ["Reply to a new review", "Chase invoice INV-0042"]) }
    func getSnapshot(in context: Context, completion: @escaping (Waiting) -> Void) { completion(placeholder(in: context)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Waiting>) -> Void) {
        Task {
            var entry = Waiting(date: .now, signedIn: false, count: 0, items: [])
            if let token = SignIn.token {
                if let r = await jobsCall(["action": "widget", "token": token]), r["ok"] as? Bool == true {
                    entry = Waiting(date: .now, signedIn: true, count: r["waiting"] as? Int ?? 0, items: (r["items"] as? [String]) ?? [])
                } else {
                    entry = Waiting(date: .now, signedIn: true, count: -1, items: [])   // couldn't reach Jobs this time
                }
            }
            completion(Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(30 * 60))))
        }
    }
}

struct WidgetView: View {
    @Environment(\.widgetFamily) var family
    let e: Waiting
    private let navy = Color(red: Jobs.navy.r, green: Jobs.navy.g, blue: Jobs.navy.b)

    var body: some View {
        Group {
            switch family {
            case .accessoryRectangular:
                VStack(alignment: .leading) {
                    Text("Jobs").font(.headline)
                    Text(line).font(.caption)
                }
            default:
                VStack(alignment: .leading, spacing: 6) {
                    Text("Jobs").font(.system(.headline, design: .serif)).foregroundStyle(navy)
                    if e.signedIn && e.count >= 0 {
                        Text(e.count == 0 ? "All done" : "\(e.count)").font(.system(size: e.count == 0 ? 22 : 40, weight: .bold)).foregroundStyle(.primary)
                        Text(e.count == 0 ? "Nothing waiting for you" : "waiting for your yes").font(.caption).foregroundStyle(.secondary)
                        if family == .systemMedium {
                            ForEach(e.items.prefix(2), id: \.self) { Text("• \($0)").font(.caption).lineLimit(1) }
                        }
                    } else {
                        Text(line).font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .widgetURL(URL(string: "jobs://open?path=/jobs"))
        .modifier(Background())
    }

    private var line: String {
        if !e.signedIn { return "Open Jobs and sign in" }
        if e.count < 0 { return "Couldn't check just now" }
        return e.count == 0 ? "Nothing waiting" : "\(e.count) waiting for your yes"
    }
}

private struct Background: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) { content.containerBackground(.background, for: .widget) } else { content.padding() }
    }
}

@main
struct JobsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "JobsWaiting", provider: Provider()) { WidgetView(e: $0) }
            .configurationDisplayName("Waiting for you")
            .description("What Jobs needs your yes on.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}
