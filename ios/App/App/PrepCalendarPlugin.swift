import Capacitor
import EventKit
import Foundation

/// No calendar access until an explicit tap. The bridge never returns event
/// contents. It can change only single-day, non-recurring tasks it created.
@objc(PrepCalendarPlugin)
public final class PrepCalendarPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PrepCalendarPlugin"
    public let jsName = "PrepCalendar"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "choose", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "task", returnType: CAPPluginReturnPromise)
    ]

    private lazy var store = EKEventStore()

    private var granted: Bool {
        let status = EKEventStore.authorizationStatus(for: .event)
        if #available(iOS 17.0, *) { return status == .fullAccess }
        return status == .authorized
    }

    @objc func choose(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let finish: (Bool, Error?) -> Void = { ok, _ in
                DispatchQueue.main.async {
                    guard ok, self.granted else {
                        call.reject("calendar_denied")
                        return
                    }
                    let choices = self.store.calendars(for: .event)
                        .filter { $0.allowsContentModifications && !$0.isSubscribed }
                        .map { ["id": $0.calendarIdentifier, "title": $0.title ?? ""] }
                    call.resolve(["calendars": choices])
                }
            }
            if self.granted { finish(true, nil) }
            else if #available(iOS 17.0, *) {
                self.store.requestFullAccessToEvents(completion: finish)
            } else {
                self.store.requestAccess(to: .event, completion: finish)
            }
        }
    }

    // EventKit all-day events are floating Gregorian days, not UTC timestamps.
    private var calendar: Calendar {
        var value = Calendar(identifier: .gregorian)
        value.timeZone = .current
        return value
    }

    private func iso(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    private func day(_ value: String?) -> Date? {
        guard let value = value, value.utf8.count == 10 else { return nil }
        let pieces = value.split(separator: "-").compactMap { Int($0) }
        guard pieces.count == 3, (1900...9999).contains(pieces[0]),
              let date = calendar.date(from: DateComponents(year: pieces[0], month: pieces[1], day: pieces[2])),
              iso(date) == value else { return nil }
        return date
    }

    @objc func task(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.granted,
                  let id = call.getString("calendar"),
                  let selected = self.store.calendar(withIdentifier: id),
                  selected.allowedEntityTypes.contains(.event),
                  selected.allowsContentModifications, !selected.isSubscribed,
                  let key = UUID(uuidString: call.getString("key") ?? ""),
                  let marker = URL(string: "urn:uuid:" + key.uuidString.lowercased()),
                  let action = call.getString("action") else {
                call.reject("calendar_unavailable")
                return
            }
            let store = self.store
            let cal = self.calendar
            let item = call.getString("item") ?? ""
            let event: EKEvent
            if action == "create" || action == "restore" {
                guard (action == "restore" || item.isEmpty), let name = call.getString("title"),
                      !name.isEmpty, name.count < 90, !name.contains("\n") else {
                    call.reject("calendar_invalid")
                    return
                }
                if action == "restore" {
                    // Never replace an inaccessible or edited event. Search the
                    // original marker again in case a previous reply was lost.
                    guard (item.isEmpty || store.calendarItem(withIdentifier: item) == nil),
                          let day = self.day(call.getString("date")),
                          let lower = cal.date(byAdding: .month, value: -18, to: day),
                          let upper = cal.date(byAdding: .month, value: 18, to: day) else {
                        call.reject("calendar_changed")
                        return
                    }
                    let predicate = store.predicateForEvents(withStart: lower, end: upper, calendars: [selected])
                    let matches = store.events(matching: predicate).filter { $0.url == marker }
                    if !matches.isEmpty {
                        guard matches.count == 1, let same = matches.first,
                              same.isAllDay, !same.hasRecurrenceRules, !same.hasAttendees,
                              !same.isDetached, same.status != .canceled, let start = same.startDate,
                              let end = same.endDate, end > start, start == day,
                              end == cal.date(byAdding: .day, value: 1, to: day) else {
                            call.reject("calendar_changed")
                            return
                        }
                        call.resolve(["date": self.iso(start), "item": same.calendarItemIdentifier, "alarm": same.hasAlarms])
                        return
                    }
                }
                event = EKEvent(eventStore: store)
                event.title = name
                event.calendar = selected
                event.url = marker
                event.isAllDay = true
                event.timeZone = nil
            } else {
                let existing: EKEvent?
                if action == "read", item.isEmpty,
                   let start = self.day(call.getString("original")),
                   let end = cal.date(byAdding: .day, value: 1, to: start) {
                    // Recovery only when a creation was interrupted before the
                    // native identifier was returned. Never retry an insert.
                    let predicate = store.predicateForEvents(withStart: start, end: end, calendars: [selected])
                    let matches = store.events(matching: predicate).filter { $0.url == marker }
                    existing = matches.count == 1 ? matches.first : nil
                } else {
                    existing = item.isEmpty ? nil : store.calendarItem(withIdentifier: item) as? EKEvent
                }
                guard let current = existing, current.calendar?.calendarIdentifier == id,
                      current.url == marker, current.isAllDay, !current.hasRecurrenceRules,
                      !current.hasAttendees, current.status != .canceled, !current.isDetached,
                      let start = current.startDate, let end = current.endDate,
                      let next = cal.date(byAdding: .day, value: 1, to: start),
                      end > start, end <= next else {
                    call.resolve(["unavailable": true])
                    return
                }
                let day = self.iso(start)
                if action == "read" {
                    call.resolve(["date": day, "item": current.calendarItemIdentifier, "alarm": current.hasAlarms])
                    return
                }
                guard (action == "move" || action == "remove" || action == "alarm"),
                      call.getString("expected") == day else {
                    call.reject("calendar_changed")
                    return
                }
                event = current
            }
            do {
                if action == "remove" {
                    guard (event.notes ?? "").isEmpty, (event.location ?? "").isEmpty else {
                        call.reject("calendar_changed")
                        return
                    }
                    try store.remove(event, span: .thisEvent, commit: true)
                    call.resolve(["removed": true])
                    return
                }
                guard let start = self.day(call.getString("date")),
                      action != "alarm" || self.iso(start) == call.getString("expected"),
                      let end = cal.date(byAdding: .day, value: 1, to: start) else {
                    call.reject("calendar_invalid")
                    return
                }
                if action != "alarm" {
                    event.startDate = start
                    event.endDate = end
                }
                // Calculate local 09:00 using the calendar, not a fixed number of
                // elapsed hours from midnight, including daylight-saving days.
                if action != "move", !event.hasAlarms,
                   let at = cal.date(bySettingHour: 9, minute: 0, second: 0, of: start) {
                    event.addAlarm(EKAlarm(relativeOffset: at.timeIntervalSince(start)))
                }
                try store.save(event, span: .thisEvent, commit: true)
                call.resolve(["item": event.calendarItemIdentifier, "date": self.iso(start), "alarm": event.hasAlarms])
            } catch {
                call.reject("calendar_save_failed")
            }
        }
    }
}
