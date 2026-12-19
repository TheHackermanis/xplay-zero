import Foundation
import IOKit.pwr_mgt

public final class PowerManager: @unchecked Sendable {
    private let lock = NSLock()
    private var displayAssertionId: IOPMAssertionID = 0
    private var systemAssertionId: IOPMAssertionID = 0
    private var activityToken: NSObjectProtocol?
    private var active = false

    public init() {}

    deinit {
        deactivate()
    }

    public var isActive: Bool {
        lock.lock()
        defer { lock.unlock() }
        return active
    }

    public func activate() {
        lock.lock()
        defer { lock.unlock() }
        guard !active else { return }

        let reason = "XPlay Zero low-latency Xbox streaming" as CFString
        IOPMAssertionCreateWithName(
            kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString,
            IOPMAssertionLevel(kIOPMAssertionLevelOn),
            reason,
            &displayAssertionId
        )
        IOPMAssertionCreateWithName(
            kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
            IOPMAssertionLevel(kIOPMAssertionLevelOn),
            reason,
            &systemAssertionId
        )

        activityToken = ProcessInfo.processInfo.beginActivity(
            options: [.userInitiated, .latencyCritical],
            reason: "XPlay Zero low-latency streaming"
        )
        active = true
    }

    public func deactivate() {
        lock.lock()
        defer { lock.unlock() }
        guard active else { return }

        if displayAssertionId != 0 {
            IOPMAssertionRelease(displayAssertionId)
            displayAssertionId = 0
        }
        if systemAssertionId != 0 {
            IOPMAssertionRelease(systemAssertionId)
            systemAssertionId = 0
        }
        if let token = activityToken {
            ProcessInfo.processInfo.endActivity(token)
            activityToken = nil
        }
        active = false
    }
}
