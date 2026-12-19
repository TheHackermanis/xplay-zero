import Foundation
import CoreWLAN
import Darwin

public struct PingStats: Codable, Sendable {
    public let target: String
    public let minMs: Double
    public let avgMs: Double
    public let maxMs: Double
    public let jitterMs: Double
    public let packetLossPct: Double
}

public struct StunResult: Codable, Sendable {
    public let ipv4Reachable: Bool
    public let ipv4MappedEndpoint: String?
    public let natType: String
    public let ipv6Reachable: Bool
    public let ipv6Address: String?
}

public struct DiagnosticReport: Codable, Sendable {
    public let interfaceName: String
    public let interfaceType: String
    public let gatewayIp: String?
    public let wifiBand: String
    public let wifiChannel: Int?
    public let wifiRssi: Int?
    public let wifiNoise: Int?
    public let wifiSnr: Int?
    public let wifiTxRateMbps: Double?
    public let awdlUp: Bool
    public let awdlPermissionsConfigured: Bool
    public let gatewayPing: PingStats?
    public let internetPing: PingStats?
    public let stun: StunResult
    public let tailscaleStatus: String
    public let recommendations: [String]
}

public enum NetworkDoctor {
    public static func quickInterfaceSnapshot() -> (type: String, band: String, rssi: Int?, snr: Int?, txRate: Double?) {
        let ifaceName = defaultRouteInterface() ?? "en0"
        if let cw = CWWiFiClient.shared().interface(), cw.interfaceName == ifaceName {
            let ch = cw.wlanChannel()
            let band: String
            switch ch?.channelBand {
            case .band2GHz: band = "2.4GHz"
            case .band5GHz: band = "5GHz"
            case .band6GHz: band = "6GHz"
            default: band = "Wi-Fi"
            }
            let rssi = cw.rssiValue()
            let noise = cw.noiseMeasurement()
            let snr = (rssi != 0 && noise != 0) ? (rssi - noise) : nil
            let tx = cw.transmitRate() > 0 ? cw.transmitRate() : nil
            return ("Wi-Fi", band, rssi != 0 ? rssi : nil, snr, tx)
        }
        return (ifaceName.hasPrefix("en") ? "Ethernet" : ifaceName, "", nil, nil, nil)
    }

    public static func runFullDiagnostic() -> DiagnosticReport {
        let (ifaceName, gateway) = defaultRouteInfo()
        let resolvedIface = ifaceName ?? "en0"
        let cw = CWWiFiClient.shared().interface()
        let isWifi = (cw?.interfaceName == resolvedIface)

        var ifaceType = isWifi ? "Wi-Fi" : "Ethernet"
        var wifiBand = ""
        var wifiChannel: Int?
        var wifiRssi: Int?
        var wifiNoise: Int?
        var wifiSnr: Int?
        var wifiTxRate: Double?

        if isWifi, let cw {
            let ch = cw.wlanChannel()
            wifiChannel = ch?.channelNumber
            switch ch?.channelBand {
            case .band2GHz: wifiBand = "2.4GHz"
            case .band5GHz: wifiBand = "5GHz"
            case .band6GHz: wifiBand = "6GHz"
            default: wifiBand = "Wi-Fi"
            }
            let rssi = cw.rssiValue()
            let noise = cw.noiseMeasurement()
            if rssi != 0 { wifiRssi = rssi }
            if noise != 0 { wifiNoise = noise }
            if rssi != 0 && noise != 0 { wifiSnr = rssi - noise }
            if cw.transmitRate() > 0 { wifiTxRate = cw.transmitRate() }
        } else if resolvedIface.hasPrefix("utun") {
            ifaceType = "VPN/Tunnel"
        }

        let awdlUp = AWDLController.isInterfaceUp("awdl0")
        let awdlPerms = AWDLController.hasPasswordlessPermissions()

        let gwPing = gateway.flatMap { measurePing(target: $0) }
        let inetPing = measurePing(target: "1.1.1.1")
        let stun = probeStun()
        let tailscale = detectTailscale()

        var recs: [String] = []
        if awdlUp {
            recs.append(
                awdlPerms
                    ? "awdl0 est actif : activez le Mode Turbo avant de jouer pour couper les pics Wi-Fi de 50-100 ms."
                    : "awdl0 est actif : lancez ./scripts/setup-awdl-permissions.sh puis activez Turbo pour supprimer les pics Wi-Fi."
            )
        }
        if isWifi && wifiBand == "2.4GHz" {
            recs.append("Wi-Fi sur 2.4 GHz détecté : basculez sur 5 GHz ou 6 GHz (ou Ethernet USB-C) pour éviter la gigue.")
        }
        if let snr = wifiSnr, snr < 20 {
            recs.append("Signal Wi-Fi faible (SNR \(snr) dB) : rapprochez-vous du routeur ou passez en Ethernet.")
        }
        if stun.natType.contains("Symétrique") {
            recs.append("NAT Symétrique / CGNAT détecté : hors de chez vous, utilisez un sous-réseau Tailscale maison ou IPv6 direct pour éviter les relais TURN.")
        }
        if !stun.ipv6Reachable {
            recs.append("IPv6 sortant indisponible sur ce réseau : le trafic utilisera IPv4 (activez IPv6 sur votre box si possible).")
        }
        if recs.isEmpty {
            recs.append("Lien réseau sain : prêt pour le streaming basse latence.")
        }

        return DiagnosticReport(
            interfaceName: resolvedIface,
            interfaceType: ifaceType,
            gatewayIp: gateway,
            wifiBand: wifiBand,
            wifiChannel: wifiChannel,
            wifiRssi: wifiRssi,
            wifiNoise: wifiNoise,
            wifiSnr: wifiSnr,
            wifiTxRateMbps: wifiTxRate,
            awdlUp: awdlUp,
            awdlPermissionsConfigured: awdlPerms,
            gatewayPing: gwPing,
            internetPing: inetPing,
            stun: stun,
            tailscaleStatus: tailscale,
            recommendations: recs
        )
    }

    private static func defaultRouteInterface() -> String? {
        defaultRouteInfo().0
    }

    private static func defaultRouteInfo() -> (String?, String?) {
        let out = runCommand("/sbin/route", ["-n", "get", "default"])
        var iface: String?
        var gw: String?
        for line in out.components(separatedBy: "\n") {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("interface:") {
                iface = trimmed.replacingOccurrences(of: "interface:", with: "").trimmingCharacters(in: .whitespaces)
            } else if trimmed.hasPrefix("gateway:") {
                gw = trimmed.replacingOccurrences(of: "gateway:", with: "").trimmingCharacters(in: .whitespaces)
            }
        }
        return (iface, gw)
    }

    public static func measurePing(target: String, count: Int = 8) -> PingStats? {
        let out = runCommand("/sbin/ping", ["-c", "\(count)", "-i", "0.2", "-W", "1000", target])
        guard !out.isEmpty else { return nil }

        var lossPct = 100.0
        for line in out.components(separatedBy: "\n") {
            if line.contains("packet loss") {
                if let range = line.range(of: #"([0-9]+(?:\.[0-9]+)?)%\s*packet loss"#, options: .regularExpression) {
                    let sub = String(line[range])
                    let numStr = sub.components(separatedBy: "%").first?.trimmingCharacters(in: .whitespaces) ?? "100"
                    lossPct = Double(numStr) ?? 100.0
                }
            }
            if line.contains("round-trip") || line.contains("rtt ") {
                if let eqIdx = line.firstIndex(of: "=") {
                    let after = line[line.index(after: eqIdx)...]
                        .replacingOccurrences(of: "ms", with: "")
                        .trimmingCharacters(in: .whitespaces)
                    let parts = after.split(separator: "/").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
                    if parts.count >= 4 {
                        return PingStats(
                            target: target,
                            minMs: parts[0],
                            avgMs: parts[1],
                            maxMs: parts[2],
                            jitterMs: parts[3],
                            packetLossPct: lossPct
                        )
                    }
                }
            }
        }
        return nil
    }

    public static func probeStun() -> StunResult {
        let sock4 = socket(AF_INET, SOCK_DGRAM, 0)
        var mapped1: (String, UInt16)?
        var mapped2: (String, UInt16)?

        if sock4 >= 0 {
            defer { close(sock4) }
            var tv = timeval(tv_sec: 1, tv_usec: 500_000)
            setsockopt(sock4, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

            mapped1 = stunQuery(sock: sock4, host: "stun.cloudflare.com", port: 3478, family: AF_INET)
            mapped2 = stunQuery(sock: sock4, host: "stun.l.google.com", port: 19302, family: AF_INET)
        }

        let natType: String
        if let m1 = mapped1, let m2 = mapped2 {
            natType = (m1.0 == m2.0 && m1.1 == m2.1) ? "Cone / Ouvert (P2P direct possible)" : "Symétrique / CGNAT (risque de relais TURN)"
        } else if mapped1 != nil || mapped2 != nil {
            natType = "Partiel (1 serveur STUN joignable)"
        } else {
            natType = "UDP bloqué ou hors ligne"
        }

        var ipv6Mapped: (String, UInt16)?
        let sock6 = socket(AF_INET6, SOCK_DGRAM, 0)
        if sock6 >= 0 {
            defer { close(sock6) }
            var tv = timeval(tv_sec: 1, tv_usec: 500_000)
            setsockopt(sock6, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
            ipv6Mapped = stunQuery(sock: sock6, host: "stun.cloudflare.com", port: 3478, family: AF_INET6)
        }

        return StunResult(
            ipv4Reachable: mapped1 != nil || mapped2 != nil,
            ipv4MappedEndpoint: (mapped1 ?? mapped2).map { "\($0.0):\($0.1)" },
            natType: natType,
            ipv6Reachable: ipv6Mapped != nil,
            ipv6Address: ipv6Mapped?.0
        )
    }

    private static func stunQuery(sock: Int32, host: String, port: UInt16, family: Int32) -> (String, UInt16)? {
        var hints = addrinfo()
        hints.ai_family = family
        hints.ai_socktype = SOCK_DGRAM
        var res: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, String(port), &hints, &res) == 0, let first = res else {
            return nil
        }
        defer { freeaddrinfo(first) }

        let txId: [UInt8] = (0..<12).map { _ in UInt8.random(in: 0...255) }
        var req: [UInt8] = [
            0x00, 0x01, // Binding Request
            0x00, 0x00, // Message Length
            0x21, 0x12, 0xA4, 0x42, // Magic Cookie
        ]
        req.append(contentsOf: txId)

        let sent = sendto(sock, req, req.count, 0, first.pointee.ai_addr, first.pointee.ai_addrlen)
        guard sent == req.count else { return nil }

        var buf = [UInt8](repeating: 0, count: 512)
        let n = recv(sock, &buf, buf.count, 0)
        guard n >= 20 else { return nil }
        return parseStunXorMappedAddress(Array(buf.prefix(n)), txId: txId)
    }

    public static func parseStunXorMappedAddress(_ packet: [UInt8], txId: [UInt8]) -> (String, UInt16)? {
        guard packet.count >= 20, packet[0] == 0x01, packet[1] == 0x01 else { return nil }
        let magic: [UInt8] = [0x21, 0x12, 0xA4, 0x42]
        let msgLen = Int(packet[2]) << 8 | Int(packet[3])
        let end = min(packet.count, 20 + msgLen)
        var offset = 20

        while offset + 4 <= end {
            let attrType = (UInt16(packet[offset]) << 8) | UInt16(packet[offset + 1])
            let attrLen = Int((UInt16(packet[offset + 2]) << 8) | UInt16(packet[offset + 3]))
            let valStart = offset + 4
            if valStart + attrLen > end { break }

            if attrType == 0x0020 && attrLen >= 8 { // XOR-MAPPED-ADDRESS
                let fam = packet[valStart + 1]
                let xPort = (UInt16(packet[valStart + 2]) << 8) | UInt16(packet[valStart + 3])
                let port = xPort ^ 0x2112

                if fam == 0x01 && attrLen >= 8 {
                    let ipBytes = (0..<4).map { packet[valStart + 4 + $0] ^ magic[$0] }
                    return (ipBytes.map(String.init).joined(separator: "."), port)
                } else if fam == 0x02 && attrLen >= 20 && txId.count == 12 {
                    let mask = magic + txId
                    var raw = [UInt8](repeating: 0, count: 16)
                    for i in 0..<16 {
                        raw[i] = packet[valStart + 4 + i] ^ mask[i]
                    }
                    var addr = in6_addr()
                    memcpy(&addr, raw, 16)
                    var strBuf = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
                    if inet_ntop(AF_INET6, &addr, &strBuf, socklen_t(INET6_ADDRSTRLEN)) != nil {
                        return (String(cString: strBuf), port)
                    }
                }
            }

            let padded = (attrLen + 3) & ~3
            offset = valStart + padded
        }
        return nil
    }

    private static func detectTailscale() -> String {
        let paths = ["/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]
        guard let bin = paths.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            return "Non installé"
        }
        let out = runCommand(bin, ["status", "--json"])
        guard let data = out.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let backendState = json["BackendState"] as? String else {
            return "Installé (état inconnu)"
        }
        return backendState
    }

    private static func runCommand(_ path: String, _ args: [String]) -> String {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: path)
        proc.arguments = args
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = Pipe()
        do {
            try proc.run()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            proc.waitUntilExit()
            return String(data: data, encoding: .utf8) ?? ""
        } catch {
            return ""
        }
    }
}
