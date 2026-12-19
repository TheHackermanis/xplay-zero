import AppKit
import SwiftUI
import XPlayZeroCore

@MainActor
final class MenuBarStore: ObservableObject {
    @Published var status: CompanionStatusPayload
    @Published var doctorReport: DiagnosticReport?
    @Published var runningDoctor = false

    private let controller = TurboController.shared
    private var refreshTimer: Timer?

    init() {
        self.status = controller.statusPayload()
        controller.setOnStateChange { [weak self] in
            Task { @MainActor in
                self?.refresh()
            }
        }
        refreshTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.refresh()
            }
        }
    }

    func refresh() {
        status = controller.statusPayload()
    }

    func setTurbo(_ enabled: Bool) {
        controller.setManualTurbo(enabled)
        refresh()
    }

    func launchChrome() {
        _ = ChromeLauncher.launchPlayXbox()
    }

    func runDoctor() {
        guard !runningDoctor else { return }
        runningDoctor = true
        Task.detached(priority: .userInitiated) {
            let report = NetworkDoctor.runFullDiagnostic()
            await MainActor.run {
                self.doctorReport = report
                self.runningDoctor = false
                self.refresh()
            }
        }
    }

    func quitApp() {
        controller.shutdown()
        NSApp.terminate(nil)
    }
}

struct MenuBarPopoverView: View {
    @ObservedObject var store: MenuBarStore

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("XPlay Zero")
                        .font(.headline)
                    Text(store.status.turboActive ? "Mode Turbo actif" : "En veille · Prêt pour play.xbox.com")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Toggle("", isOn: Binding(
                    get: { store.status.turboActive },
                    set: { store.setTurbo($0) }
                ))
                .toggleStyle(.switch)
                .labelsHidden()
            }

            Divider()

            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 5) {
                GridRow {
                    Text("Réseau")
                        .foregroundStyle(.secondary)
                    Text("\(store.status.interfaceType) \(store.status.wifiBand)")
                        .monospacedDigit()
                }
                if let rssi = store.status.wifiRssi, let snr = store.status.wifiSnr {
                    GridRow {
                        Text("Signal Wi-Fi")
                            .foregroundStyle(.secondary)
                        Text("RSSI \(rssi) dBm · SNR \(snr) dB")
                            .monospacedDigit()
                    }
                }
                GridRow {
                    Text("AWDL (awdl0)")
                        .foregroundStyle(.secondary)
                    Text(store.status.awdlUp ? "Actif" : "Coupé (\(store.status.awdlBlocksCount) blocages)")
                        .monospacedDigit()
                }
                GridRow {
                    Text("Bridge Chrome")
                        .foregroundStyle(.secondary)
                    Text("127.0.0.1:47891 · \(store.status.sessionActive ? "Stream en cours" : "En écoute")")
                        .monospacedDigit()
                }
                if let st = store.status.streamStats {
                    GridRow {
                        Text("Flux WebRTC")
                            .foregroundStyle(.secondary)
                        Text(String(format: "%dx%d@%.0f · %.1f Mbps · RTT %.0fms · %@", st.width ?? 0, st.height ?? 0, st.fps ?? 0, st.bitrateMbps ?? 0, st.rttMs ?? 0, st.icePath ?? "DIRECT"))
                            .monospacedDigit()
                    }
                }
            }
            .font(.subheadline)

            if !store.status.awdlPermissionsConfigured {
                Divider()
                Text("Permissions AWDL requises : exécutez ./scripts/setup-awdl-permissions.sh dans Terminal.")
                    .font(.caption)
                    .foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let report = store.doctorReport {
                Divider()
                VStack(alignment: .leading, spacing: 3) {
                    if let inet = report.internetPing {
                        Text(String(format: "Internet : %.1f ms (gigue %.1f ms, perte %.1f%%)", inet.avgMs, inet.jitterMs, inet.packetLossPct))
                            .font(.caption)
                            .monospacedDigit()
                    }
                    Text("NAT : \(report.stun.natType)")
                        .font(.caption)
                    Text("IPv6 : \(report.stun.ipv6Reachable ? "Disponible" : "Indisponible")")
                        .font(.caption)
                }
            }

            Divider()

            HStack(spacing: 8) {
                Button("Ouvrir play.xbox.com") {
                    store.launchChrome()
                }
                .buttonStyle(.borderedProminent)

                Button(store.runningDoctor ? "Analyse..." : "Diagnostic") {
                    store.runDoctor()
                }
                .disabled(store.runningDoctor)

                Spacer()

                Button("Quitter") {
                    store.quitApp()
                }
            }
            .controlSize(.small)
        }
        .padding(14)
        .frame(width: 340)
    }
}

@main
@MainActor
final class XPlayZeroMenuBarApp: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private var popover: NSPopover!
    private var bridge: LocalBridgeServer!
    private var store: MenuBarStore!

    static func main() {
        let app = NSApplication.shared
        let delegate = XPlayZeroMenuBarApp()
        app.delegate = delegate
        app.setActivationPolicy(.accessory)
        app.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        store = MenuBarStore()
        bridge = LocalBridgeServer(controller: .shared)
        try? bridge.start()

        popover = NSPopover()
        popover.behavior = .transient
        popover.contentViewController = NSHostingController(rootView: MenuBarPopoverView(store: store))

        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            button.image = NSImage(systemSymbolName: "gamecontroller.fill", accessibilityDescription: "XPlay Zero")
            button.action = #selector(togglePopover(_:))
            button.target = self
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        bridge?.stop()
        TurboController.shared.shutdown()
    }

    @objc private func togglePopover(_ sender: AnyObject?) {
        guard let button = statusItem.button else { return }
        if popover.isShown {
            popover.performClose(sender)
        } else {
            store.refresh()
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            NSApp.activate(ignoringOtherApps: true)
        }
    }
}
