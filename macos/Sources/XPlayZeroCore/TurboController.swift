import Foundation

public struct StreamStatsPayload: Codable, Sendable {
    public let mode: String?
    public let icePath: String?
    public let isIpv6: Bool?
    public let remoteIp: String?
    public let rttMs: Double?
    public let jitterMs: Double?
    public let packetLossPct: Double?
    public let targetBufferMs: Double?
    public let actualBufferMs: Double?
    public let decoder: String?
    public let decodeTimeMs: Double?
    public let width: Int?
    public let height: Int?
    public let fps: Double?
    public let bitrateMbps: Double?
    public let codec: String?
    public let framesDropped: Int?
}

public struct CompanionStatusPayload: Codable, Sendable {
    public let reachable: Bool
    public let turboActive: Bool
    public let sessionActive: Bool
    public let awdlUp: Bool
    public let awdlSuppressionActive: Bool
    public let awdlPermissionsConfigured: Bool
    public let awdlBlocksCount: Int
    public let interfaceType: String
    public let wifiBand: String
    public let wifiRssi: Int?
    public let wifiSnr: Int?
    public let wifiTxRateMbps: Double?
    public let uptimeSeconds: Int
    public let streamStats: StreamStatsPayload?
}

public final class TurboController: @unchecked Sendable {
    public static let shared = TurboController()

    private let lock = NSLock()
    private let awdl = AWDLController()
    private let power = PowerManager()
    private let startedAt = Date()

    private var manualTurbo = false
    private var sessionActive = false
    private var lastHeartbeat: Date?
    private var latestStats: StreamStatsPayload?
    private var watchdogTimer: DispatchSourceTimer?
    private var onStateChange: (@Sendable () -> Void)?

    public init() {}

    public func setOnStateChange(_ handler: (@Sendable () -> Void)?) {
        lock.lock()
        onStateChange = handler
        lock.unlock()
    }

    public func setManualTurbo(_ enabled: Bool) {
        lock.lock()
        manualTurbo = enabled
        applyDesiredStateLocked()
        lock.unlock()
        notifyChange()
    }

    public func toggleManualTurbo() {
        lock.lock()
        manualTurbo.toggle()
        applyDesiredStateLocked()
        lock.unlock()
        notifyChange()
    }

    public func startSession() {
        lock.lock()
        sessionActive = true
        lastHeartbeat = Date()
        ensureWatchdogLocked()
        applyDesiredStateLocked()
        lock.unlock()
        notifyChange()
    }

    public func heartbeatSession(stats: StreamStatsPayload? = nil) {
        lock.lock()
        if !sessionActive {
            sessionActive = true
            ensureWatchdogLocked()
            applyDesiredStateLocked()
        }
        lastHeartbeat = Date()
        if let stats {
            latestStats = stats
        }
        lock.unlock()
    }

    public func stopSession() {
        lock.lock()
        sessionActive = false
        lastHeartbeat = nil
        latestStats = nil
        watchdogTimer?.cancel()
        watchdogTimer = nil
        applyDesiredStateLocked()
        lock.unlock()
        notifyChange()
    }

    public func shutdown() {
        lock.lock()
        manualTurbo = false
        sessionActive = false
        latestStats = nil
        watchdogTimer?.cancel()
        watchdogTimer = nil
        awdl.stopSuppressing()
        power.deactivate()
        lock.unlock()
    }

    public func statusPayload() -> CompanionStatusPayload {
        let iface = NetworkDoctor.quickInterfaceSnapshot()
        let awdlUp = AWDLController.isInterfaceUp("awdl0")
        let perms = AWDLController.hasPasswordlessPermissions()

        lock.lock()
        let turbo = manualTurbo || sessionActive
        let sess = sessionActive
        let stats = latestStats
        lock.unlock()

        return CompanionStatusPayload(
            reachable: true,
            turboActive: turbo,
            sessionActive: sess,
            awdlUp: awdlUp,
            awdlSuppressionActive: awdl.isSuppressing,
            awdlPermissionsConfigured: perms,
            awdlBlocksCount: awdl.interceptedCount,
            interfaceType: iface.type,
            wifiBand: iface.band,
            wifiRssi: iface.rssi,
            wifiSnr: iface.snr,
            wifiTxRateMbps: iface.txRate,
            uptimeSeconds: Int(Date().timeIntervalSince(startedAt)),
            streamStats: stats
        )
    }

    private func applyDesiredStateLocked() {
        let shouldEnable = manualTurbo || sessionActive
        if shouldEnable {
            _ = awdl.startSuppressing()
            power.activate()
        } else {
            awdl.stopSuppressing()
            power.deactivate()
        }
    }

    private func ensureWatchdogLocked() {
        guard watchdogTimer == nil else { return }
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
        timer.schedule(deadline: .now() + 10, repeating: 10)
        timer.setEventHandler { [weak self] in
            self?.checkWatchdog()
        }
        watchdogTimer = timer
        timer.resume()
    }

    private func checkWatchdog() {
        var expired = false
        lock.lock()
        if sessionActive, let last = lastHeartbeat, Date().timeIntervalSince(last) > 30 {
            sessionActive = false
            lastHeartbeat = nil
            latestStats = nil
            watchdogTimer?.cancel()
            watchdogTimer = nil
            applyDesiredStateLocked()
            expired = true
        }
        lock.unlock()
        if expired {
            notifyChange()
        }
    }

    private func notifyChange() {
        lock.lock()
        let handler = onStateChange
        lock.unlock()
        if let handler {
            DispatchQueue.main.async {
                handler()
            }
        }
    }
}
