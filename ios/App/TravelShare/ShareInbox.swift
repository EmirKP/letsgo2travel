import Foundation
import Security
import CryptoKit

/// A single small, device-only record per link. Nothing in this group grants
/// access to the app's session or to any existing private keychain items.
enum ShareInbox {
    enum Failure: Error { case unavailable, ownerChanged, invalid, full }
    struct Item: Codable {
        let id: String
        let owner: String
        let url: String
        let text: String
        let createdAt: Int64
    }
    static let lifetime: Int64 = 30 * 86400 * 1000
    static var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
    static func digest(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    static func profile(_ owner: String) throws -> String {
        guard !owner.isEmpty, owner.utf8.count <= 160 else { throw Failure.invalid }
        return digest("owner/" + owner)
    }

    private static func query(_ service: String, _ account: String? = nil) throws -> [String: Any] {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "PlaceInboxGroup") as? String,
              group.hasSuffix(".tr.com.letsgo2travel.app.place-inbox"), !group.contains("$") else {
            throw Failure.unavailable
        }
        var fields: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccessGroup as String: group,
            kSecAttrService as String: "lg2t.share.v1." + service
        ]
        if let account = account { fields[kSecAttrAccount as String] = account }
        return fields
    }

    static func activate(_ profile: String) throws {
        let key = try query("session", "current")
        let value = Data(profile.utf8)
        let update = SecItemUpdate(key as CFDictionary, [kSecValueData as String: value] as CFDictionary)
        if update == errSecSuccess { return }
        guard update == errSecItemNotFound, try insert(key, value) else { throw Failure.unavailable }
    }

    static func current() throws -> String {
        var fields = try query("session", "current")
        fields[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(fields as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data, let value = String(data: data, encoding: .utf8),
              value.count == 64 else { throw Failure.unavailable }
        return value
    }

    private static func insert(_ key: [String: Any], _ value: Data) throws -> Bool {
        var fields = key
        fields[kSecValueData as String] = value
        fields[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(fields as CFDictionary, nil)
        if status == errSecDuplicateItem { return false }
        guard status == errSecSuccess else { throw Failure.unavailable }
        return true
    }

    private static func delete(_ account: String) throws {
        let key = try query("links", account)
        let status = SecItemDelete(key as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.unavailable }
    }

    static func items(for owner: String) throws -> [Item] {
        guard try current() == owner else { throw Failure.ownerChanged }
        var fields = try query("links")
        // iOS disallows returning password data with MatchLimitAll. Enumerate
        // metadata first, then fetch only the active account's items one by one.
        fields[kSecReturnAttributes as String] = true
        fields[kSecMatchLimit as String] = kSecMatchLimitAll
        var result: CFTypeRef?
        let status = SecItemCopyMatching(fields as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let records = result as? [[String: Any]] else { throw Failure.unavailable }
        let cutoff = now - lifetime
        var pending: [Item] = []
        for row in records {
            guard let account = row[kSecAttrAccount as String] as? String else { continue }
            if let date = row[kSecAttrCreationDate as String] as? Date,
               Int64(date.timeIntervalSince1970 * 1000) < cutoff {
                try delete(account)
                continue
            }
            guard account.hasPrefix(owner + "/") else { continue }
            var request = try query("links", account)
            request[kSecReturnData as String] = true
            var record: CFTypeRef?
            let read = SecItemCopyMatching(request as CFDictionary, &record)
            if read == errSecItemNotFound { continue }
            guard read == errSecSuccess, let data = record as? Data else { throw Failure.unavailable }
            let item = try JSONDecoder().decode(Item.self, from: data)
            guard item.owner == owner, account == owner + "/" + item.id else { continue }
            if item.createdAt < cutoff { try delete(account); continue }
            pending.append(item)
        }
        guard try current() == owner else { throw Failure.ownerChanged }
        return pending.sorted { $0.createdAt > $1.createdAt }
    }

    static func remove(_ id: String, owner: String) throws {
        guard try items(for: owner).contains(where: { $0.id == id }) else { return }
        try delete(owner + "/" + id)
    }

    static func clear(owner: String) throws {
        for item in try items(for: owner) { try delete(owner + "/" + item.id) }
    }

    /// Only accept one ordinary public web link. Do not navigate, resolve short
    /// links or call the network. Drop tracking parameters on social posts.
    static func link(_ source: String) -> URL? {
        guard source.utf8.count <= 2048,
              !source.contains("\\"), !source.contains(where: { $0.isWhitespace }),
              var parts = URLComponents(string: source),
              let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = parts.host?.lowercased(), !host.isEmpty, host.contains("."),
              parts.user == nil, parts.password == nil else { return nil }
        parts.fragment = nil
        if ["instagram.com", "tiktok.com"].contains(where: { host == $0 || host.hasSuffix("." + $0) }) {
            guard scheme == "https" else { return nil }
            parts.query = nil
        }
        return parts.url
    }

    static func save(_ url: URL, caption: String, owner: String) throws {
        guard let checked = link(url.absoluteString) else { throw Failure.invalid }
        let pending = try items(for: owner)
        let value = checked.absoluteString
        let id = digest(owner + "/" + value)
        if pending.contains(where: { $0.id == id }) { return }
        guard pending.count < 30 else { throw Failure.full }
        let clean = String(caption.prefix(400))
        let item = Item(id: id, owner: owner, url: value, text: clean, createdAt: now)
        let data = try JSONEncoder().encode(item)
        guard data.count <= 4096, try current() == owner else { throw Failure.invalid }
        _ = try insert(query("links", owner + "/" + id), data)
    }
}
