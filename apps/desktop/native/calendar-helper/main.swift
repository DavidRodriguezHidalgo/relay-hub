// RelayCalendar --from <ISO8601> --to <ISO8601>
// Prints one line of JSON: {"access": "...", "events": [...]}. Exits 2 on bad arguments.
import EventKit
import Foundation

struct Event: Codable {
  let id: String
  let title: String
  let start: String
  let end: String
  let allDay: Bool
  let declined: Bool
  let url: String?
  let location: String?
  let notes: String?

  // Optionals encode as null rather than being left out.
  func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(id, forKey: .id)
    try c.encode(title, forKey: .title)
    try c.encode(start, forKey: .start)
    try c.encode(end, forKey: .end)
    try c.encode(allDay, forKey: .allDay)
    try c.encode(declined, forKey: .declined)
    try c.encode(url, forKey: .url)
    try c.encode(location, forKey: .location)
    try c.encode(notes, forKey: .notes)
  }
}

struct Output: Codable {
  let access: String
  let events: [Event]
}

let formatter = ISO8601DateFormatter()
formatter.formatOptions = [.withInternetDateTime]
let fractionalFormatter = ISO8601DateFormatter()
fractionalFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(2)
}

func argument(_ name: String) -> Date {
  let args = CommandLine.arguments
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { fail("missing \(name)") }
  guard let date = formatter.date(from: args[i + 1]) ?? fractionalFormatter.date(from: args[i + 1]) else { fail("invalid \(name): \(args[i + 1])") }
  return date
}

func access(_ status: EKAuthorizationStatus) -> String {
  switch status {
  case .fullAccess: return "granted"
  case .notDetermined: return "not-determined"
  default: return "denied"  // .denied, .restricted, .writeOnly
  }
}

func emit(_ output: Output) {
  let data = try! JSONEncoder().encode(output)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
}

func readEvents(_ store: EKEventStore, from: Date, to: Date) -> [Event] {
  let predicate = store.predicateForEvents(withStart: from, end: to, calendars: nil)
  return store.events(matching: predicate).map { e in
    let declined = e.attendees?.contains { $0.isCurrentUser && $0.participantStatus == .declined } ?? false
    return Event(
      id: e.eventIdentifier ?? "",
      title: e.title ?? "",
      start: formatter.string(from: e.startDate),
      end: formatter.string(from: e.endDate),
      allDay: e.isAllDay,
      declined: declined,
      url: e.url?.absoluteString,
      location: e.location,
      notes: e.notes
    )
  }
}

let from = argument("--from")
let to = argument("--to")
let store = EKEventStore()

func finish(_ status: String) -> Never {
  emit(Output(access: status, events: status == "granted" ? readEvents(store, from: from, to: to) : []))
  exit(0)
}

let status = EKEventStore.authorizationStatus(for: .event)

// Exits 3 without output if the read hangs; the first-run permission dialog gets longer to be answered.
let watchdogSeconds: Double = status == .notDetermined ? 120 : 25
DispatchQueue.global().asyncAfter(deadline: .now() + watchdogSeconds) { exit(3) }

if status != .notDetermined { finish(access(status)) }

store.requestFullAccessToEvents { _, _ in
  finish(access(EKEventStore.authorizationStatus(for: .event)))
}
RunLoop.main.run()
