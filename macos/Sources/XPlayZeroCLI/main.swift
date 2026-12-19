import Foundation
import XPlayZeroCore

let args = Array(CommandLine.arguments.dropFirst())
let command = args.first ?? "help"

func printDoctor() {
    print("XPlay Zero — Diagnostic réseau macOS\n")
    let r = NetworkDoctor.runFullDiagnostic()
    print("Interface active   : \(r.interfaceType) (\(r.interfaceName))")
    if !r.wifiBand.isEmpty {
        let ch = r.wifiChannel.map { "canal \($0)" } ?? ""
        let sig = (r.wifiRssi != nil && r.wifiSnr != nil) ? "RSSI \(r.wifiRssi!) dBm · SNR \(r.wifiSnr!) dB" : ""
        let tx = r.wifiTxRateMbps.map { String(format: "%.0f Mbps", $0) } ?? ""
        print("Radio Wi-Fi        : \(r.wifiBand) \(ch) · \(sig) · Tx \(tx)")
    }
    print("AWDL (awdl0)       : \(r.awdlUp ? "ACTIF (source de pics 50-100 ms)" : "Inactif")")
    print("Permissions AWDL   : \(r.awdlPermissionsConfigured ? "Configurées (/etc/sudoers.d/xplay-zero)" : "Non configurées (exécutez ./scripts/setup-awdl-permissions.sh)")")

    if let gw = r.gatewayPing {
        print(String(format: "Ping passerelle    : %@ · moy %.1f ms · gigue %.1f ms · perte %.1f%%", gw.target, gw.avgMs, gw.jitterMs, gw.packetLossPct))
    }
    if let inet = r.internetPing {
        print(String(format: "Ping Internet      : %@ · moy %.1f ms · gigue %.1f ms · perte %.1f%%", inet.target, inet.avgMs, inet.jitterMs, inet.packetLossPct))
    }
    print("NAT IPv4 (STUN)    : \(r.stun.natType)\(r.stun.ipv4MappedEndpoint.map { " [\($0)]" } ?? "")")
    print("IPv6 direct (STUN) : \(r.stun.ipv6Reachable ? "Disponible (\(r.stun.ipv6Address ?? ""))" : "Indisponible")")
    print("Tailscale          : \(r.tailscaleStatus)")
    print("\nActions recommandées :")
    for rec in r.recommendations {
        print(" - \(rec)")
    }
}

func runTurboLoop(launchChrome: Bool, isolated: Bool) {
    let controller = TurboController.shared
    let server = LocalBridgeServer(controller: controller)
    do {
        try server.start()
    } catch {
        fputs("Erreur: impossible d'ouvrir 127.0.0.1:\(LocalBridgeServer.defaultPort) (\(error))\n", stderr)
        exit(1)
    }

    controller.setManualTurbo(true)
    if launchChrome {
        let ok = ChromeLauncher.launchPlayXbox(isolatedProfile: isolated)
        if !ok {
            fputs("Google Chrome introuvable dans /Applications/Google Chrome.app\n", stderr)
        }
    }

    let s = controller.statusPayload()
    print("XPlay Zero Turbo actif sur http://127.0.0.1:\(LocalBridgeServer.defaultPort)")
    print("AWDL: \(s.awdlUp ? "ACTIF (permissions sudoers manquantes)" : "COUPÉ") · Interface: \(s.interfaceType) \(s.wifiBand)")
    print("Ctrl+C pour arrêter et restaurer macOS.")

    signal(SIGINT, SIG_IGN)
    signal(SIGTERM, SIG_IGN)

    let sigInt = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
    let sigTerm = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    let stopAndExit: () -> Void = {
        print("\nRestauration d'awdl0 et arrêt...")
        server.stop()
        controller.shutdown()
        exit(0)
    }
    sigInt.setEventHandler(handler: stopAndExit)
    sigTerm.setEventHandler(handler: stopAndExit)
    sigInt.resume()
    sigTerm.resume()

    dispatchMain()
}

switch command {
case "doctor":
    printDoctor()
case "turbo":
    runTurboLoop(launchChrome: false, isolated: false)
case "launch":
    let isolated = args.contains("--isolated")
    runTurboLoop(launchChrome: true, isolated: isolated)
case "status":
    let semaphore = DispatchSemaphore(value: 0)
    let url = URL(string: "http://127.0.0.1:\(LocalBridgeServer.defaultPort)/v1/status")!
    var req = URLRequest(url: url, timeoutInterval: 1.5)
    req.httpMethod = "GET"
    URLSession.shared.dataTask(with: req) { data, _, err in
        if let data, let str = String(data: data, encoding: .utf8) {
            print(str)
        } else {
            fputs("Companion hors ligne: \(err?.localizedDescription ?? "aucune réponse")\n", stderr)
            exit(1)
        }
        semaphore.signal()
    }.resume()
    semaphore.wait()
default:
    print("""
    Usage: xplay-zero <commande>

    Commandes:
      doctor              Diagnostic réseau complet (Wi-Fi 5GHz, AWDL, ping, STUN NAT, IPv6)
      turbo               Active AWDL Guard + Anti-veille + Bridge Chrome (127.0.0.1:47891)
      launch [--isolated] Active Turbo et lance Chrome sur https://play.xbox.com/fr-fr
      status              Interroge l'état du bridge local
    """)
}
