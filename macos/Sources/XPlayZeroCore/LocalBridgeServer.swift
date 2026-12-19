import Foundation
import Darwin

public final class LocalBridgeServer: @unchecked Sendable {
    public static let defaultPort: UInt16 = 47891

    private let port: UInt16
    private let controller: TurboController
    private var listenFd: Int32 = -1
    private var running = false
    private let queue = DispatchQueue(label: "com.thehackermanis.xplayzero.bridge", attributes: .concurrent)

    public init(port: UInt16 = LocalBridgeServer.defaultPort, controller: TurboController = .shared) {
        self.port = port
        self.controller = controller
    }

    deinit {
        stop()
    }

    public static func isRequestAllowed(host: String?, origin: String?, port: UInt16 = defaultPort) -> Bool {
        guard let host = host?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
              host == "127.0.0.1:\(port)" || host == "localhost:\(port)" else {
            return false
        }
        if let origin = origin?.trimmingCharacters(in: .whitespacesAndNewlines), !origin.isEmpty {
            return origin.lowercased().hasPrefix("chrome-extension://")
        }
        return true
    }

    public func start() throws {
        guard !running else { return }

        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else {
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
        }

        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

        let bindResult = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                Darwin.bind(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindResult == 0 else {
            let err = Int(errno)
            close(fd)
            throw NSError(domain: NSPOSIXErrorDomain, code: err)
        }

        guard listen(fd, 16) == 0 else {
            let err = Int(errno)
            close(fd)
            throw NSError(domain: NSPOSIXErrorDomain, code: err)
        }

        listenFd = fd
        running = true

        queue.async { [weak self] in
            self?.acceptLoop()
        }
    }

    public func stop() {
        running = false
        if listenFd >= 0 {
            close(listenFd)
            listenFd = -1
        }
    }

    private func acceptLoop() {
        while running && listenFd >= 0 {
            var clientAddr = sockaddr_in()
            var addrLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let clientFd = withUnsafeMutablePointer(to: &clientAddr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                    accept(listenFd, sockPtr, &addrLen)
                }
            }
            if clientFd < 0 {
                if errno == EINTR { continue }
                break
            }
            queue.async { [weak self] in
                self?.handleClient(clientFd)
            }
        }
    }

    private func handleClient(_ fd: Int32) {
        defer { close(fd) }

        var tv = timeval(tv_sec: 2, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        var buffer = [UInt8](repeating: 0, count: 8192)
        let bytesRead = recv(fd, &buffer, buffer.count, 0)
        guard bytesRead > 0,
              let raw = String(bytes: buffer.prefix(bytesRead), encoding: .utf8) else {
            return
        }

        let rawParts = raw.components(separatedBy: "\r\n\r\n")
        let headerBlock = rawParts.first ?? raw
        let bodyString = rawParts.count > 1 ? rawParts.dropFirst().joined(separator: "\r\n\r\n") : ""

        let lines = headerBlock.components(separatedBy: "\r\n")
        guard let requestLine = lines.first else { return }
        let parts = requestLine.split(separator: " ")
        guard parts.count >= 2 else { return }

        let method = String(parts[0]).uppercased()
        let path = String(parts[1]).components(separatedBy: "?").first ?? "/"

        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            if line.isEmpty { break }
            if let idx = line.firstIndex(of: ":") {
                let key = line[..<idx].trimmingCharacters(in: .whitespaces).lowercased()
                let val = line[line.index(after: idx)...].trimmingCharacters(in: .whitespaces)
                headers[key] = val
            }
        }

        let origin = headers["origin"]
        guard LocalBridgeServer.isRequestAllowed(host: headers["host"], origin: origin, port: port) else {
            sendResponse(fd, status: "403 Forbidden", jsonBody: #"{"error":"forbidden"}"#, origin: nil)
            return
        }

        if method == "OPTIONS" {
            sendResponse(fd, status: "204 No Content", jsonBody: "", origin: origin)
            return
        }

        let encoder = JSONEncoder()
        switch (method, path) {
        case ("GET", "/v1/status"):
            if let data = try? encoder.encode(controller.statusPayload()),
               let json = String(data: data, encoding: .utf8) {
                sendResponse(fd, status: "200 OK", jsonBody: json, origin: origin)
            }
        case ("POST", "/v1/session/start"):
            controller.startSession()
            if let data = try? encoder.encode(controller.statusPayload()),
               let json = String(data: data, encoding: .utf8) {
                sendResponse(fd, status: "200 OK", jsonBody: json, origin: origin)
            }
        case ("POST", "/v1/session/heartbeat"):
            var stats: StreamStatsPayload?
            if let bodyData = bodyString.data(using: .utf8), !bodyData.isEmpty {
                struct HeartbeatBody: Decodable {
                    let stats: StreamStatsPayload?
                }
                stats = (try? JSONDecoder().decode(HeartbeatBody.self, from: bodyData))?.stats
            }
            controller.heartbeatSession(stats: stats)
            if let data = try? encoder.encode(controller.statusPayload()),
               let json = String(data: data, encoding: .utf8) {
                sendResponse(fd, status: "200 OK", jsonBody: json, origin: origin)
            }
        case ("POST", "/v1/session/stop"):
            controller.stopSession()
            if let data = try? encoder.encode(controller.statusPayload()),
               let json = String(data: data, encoding: .utf8) {
                sendResponse(fd, status: "200 OK", jsonBody: json, origin: origin)
            }
        case ("POST", "/v1/turbo/toggle"):
            controller.toggleManualTurbo()
            if let data = try? encoder.encode(controller.statusPayload()),
               let json = String(data: data, encoding: .utf8) {
                sendResponse(fd, status: "200 OK", jsonBody: json, origin: origin)
            }
        case ("POST", "/v1/launch-chrome"):
            let ok = ChromeLauncher.launchPlayXbox()
            sendResponse(fd, status: ok ? "200 OK" : "500 Internal Server Error", jsonBody: #"{"launched":\#(ok)}"#, origin: origin)
        case ("GET", "/v1/doctor"):
            let report = NetworkDoctor.runFullDiagnostic()
            if let data = try? encoder.encode(report),
               let json = String(data: data, encoding: .utf8) {
                sendResponse(fd, status: "200 OK", jsonBody: json, origin: origin)
            }
        default:
            sendResponse(fd, status: "404 Not Found", jsonBody: #"{"error":"not_found"}"#, origin: origin)
        }
    }

    private func sendResponse(_ fd: Int32, status: String, jsonBody: String, origin: String?) {
        let bodyBytes = Array(jsonBody.utf8)
        var headerLines = [
            "HTTP/1.1 \(status)",
            "Content-Type: application/json; charset=utf-8",
            "Content-Length: \(bodyBytes.count)",
            "Cache-Control: no-store",
            "Connection: close",
        ]
        if let origin = origin?.trimmingCharacters(in: .whitespacesAndNewlines), !origin.isEmpty {
            headerLines.append("Access-Control-Allow-Origin: \(origin)")
            headerLines.append("Access-Control-Allow-Methods: GET, POST, OPTIONS")
            headerLines.append("Access-Control-Allow-Headers: Content-Type")
            headerLines.append("Vary: Origin")
        }
        headerLines.append("")
        headerLines.append("")

        let header = headerLines.joined(separator: "\r\n")

        var packet = Array(header.utf8)
        packet.append(contentsOf: bodyBytes)
        _ = packet.withUnsafeBytes { ptr in
            send(fd, ptr.baseAddress, packet.count, 0)
        }
    }
}
