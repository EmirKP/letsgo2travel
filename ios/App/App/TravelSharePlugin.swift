import Capacitor
import Foundation

@objc(TravelSharePlugin)
public final class TravelSharePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TravelSharePlugin"
    public let jsName = "TravelShare"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setOwner", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearInbox", returnType: CAPPluginReturnPromise)
    ]
    private let queue = DispatchQueue(label: "tr.com.letsgo2travel.travel-share")

    private func perform(_ call: CAPPluginCall, action: @escaping (String) throws -> JSObject) {
        let owner = call.getString("owner") ?? ""
        queue.async {
            do {
                let result = try action(ShareInbox.profile(owner))
                call.resolve(result)
            } catch {
                call.reject("Share inbox unavailable for this account")
            }
        }
    }

    @objc func setOwner(_ call: CAPPluginCall) {
        perform(call) { owner in
            try ShareInbox.activate(owner)
            return [:]
        }
    }

    @objc func list(_ call: CAPPluginCall) {
        perform(call) { owner in
            let items: [JSObject] = try ShareInbox.items(for: owner).map {
                ["id": $0.id, "url": $0.url, "text": $0.text, "createdAt": Double($0.createdAt)]
            }
            return ["items": items]
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        perform(call) { owner in
            try ShareInbox.remove(id, owner: owner)
            return [:]
        }
    }

    @objc func clearInbox(_ call: CAPPluginCall) {
        perform(call) { owner in
            try ShareInbox.clear(owner: owner)
            return [:]
        }
    }
}
