import Foundation
import Darwin

public final class AWDLController: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.thehackermanis.xplayzero.awdl", qos: .userInteractive)
    private var routeFd: Int32 = -1
    private var readSource: DispatchSourceRead?
    private var suppressing = false
    private var blocksCount = 0

    public init() {}

    deinit {
        stopSuppressing()
    }

    public static func isInterfaceUp(_ name: String) -> Bool {
        var ifaddrPtr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddrPtr) == 0, let first = ifaddrPtr else {
            return false
        }
        defer { freeifaddrs(first) }

        var ptr: UnsafeMutablePointer<ifaddrs>? = first
        while let current = ptr {
            if let cName = current.pointee.ifa_name, String(cString: cName) == name {
                let flags = Int32(current.pointee.ifa_flags)
                if (flags & IFF_UP) != 0 {
                    return true
                }
            }
            ptr = current.pointee.ifa_next
        }
        return false
    }

    private static let permLock = NSLock()
    private static var cachedPermResult: (value: Bool, timestamp: Date)?

    public static func hasPasswordlessPermissions() -> Bool {
        permLock.lock()
        if let cached = cachedPermResult, Date().timeIntervalSince(cached.timestamp) < 15 {
            permLock.unlock()
            return cached.value
        }
        permLock.unlock()

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/sudo")
        proc.arguments = ["-n", "-l", "/sbin/ifconfig", "awdl0", "down"]
        proc.standardOutput = Pipe()
        proc.standardError = Pipe()
        var ok = false
        do {
            try proc.run()
            proc.waitUntilExit()
            ok = proc.terminationStatus == 0
        } catch {
            ok = false
        }

        permLock.lock()
        cachedPermResult = (ok, Date())
        permLock.unlock()
        return ok
    }

    public var isSuppressing: Bool {
        queue.sync { suppressing }
    }

    public var interceptedCount: Int {
        queue.sync { blocksCount }
    }

    @discardableResult
    public func startSuppressing() -> Bool {
        queue.sync {
            if suppressing { return true }
            let ok = runIfconfig("awdl0", up: false)
            _ = runIfconfig("llw0", up: false)
            suppressing = true
            startRouteMonitor()
            return ok
        }
    }

    public func stopSuppressing() {
        queue.sync {
            guard suppressing else { return }
            suppressing = false
            if let source = readSource {
                source.cancel()
                readSource = nil
                routeFd = -1
            } else if routeFd >= 0 {
                close(routeFd)
                routeFd = -1
            }
            _ = runIfconfig("awdl0", up: true)
            _ = runIfconfig("llw0", up: true)
        }
    }

    private func startRouteMonitor() {
        let fd = socket(PF_ROUTE, SOCK_RAW, 0)
        guard fd >= 0 else { return }
        _ = fcntl(fd, F_SETFL, O_NONBLOCK)
        routeFd = fd

        let awdlIndex = if_nametoindex("awdl0")
        let llwIndex = if_nametoindex("llw0")
        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        source.setEventHandler { [weak self] in
            guard let self, self.suppressing else { return }
            var buffer = [UInt8](repeating: 0, count: 4096)
            while true {
                let bytesRead = read(fd, &buffer, buffer.count)
                if bytesRead <= 0 { break }
                if bytesRead >= MemoryLayout<if_msghdr>.size {
                    buffer.withUnsafeBytes { rawPtr in
                        let hdr = rawPtr.load(as: if_msghdr.self)
                        if Int32(hdr.ifm_type) == RTM_IFINFO && (hdr.ifm_flags & IFF_UP) != 0 {
                            let idx = UInt32(hdr.ifm_index)
                            if idx == awdlIndex && self.runIfconfig("awdl0", up: false) {
                                self.blocksCount += 1
                            } else if idx == llwIndex {
                                _ = self.runIfconfig("llw0", up: false)
                            }
                        }
                    }
                }
            }
        }
        source.setCancelHandler {
            close(fd)
        }
        readSource = source
        source.resume()
    }

    @discardableResult
    private func runIfconfig(_ iface: String, up: Bool) -> Bool {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/sudo")
        proc.arguments = ["-n", "/sbin/ifconfig", iface, up ? "up" : "down"]
        proc.standardOutput = Pipe()
        proc.standardError = Pipe()
        do {
            try proc.run()
            proc.waitUntilExit()
            return proc.terminationStatus == 0
        } catch {
            return false
        }
    }
}
