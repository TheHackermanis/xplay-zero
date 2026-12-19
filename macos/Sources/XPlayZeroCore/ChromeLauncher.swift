import Foundation

public enum ChromeLauncher {
    public static let chromeExecutable = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

    public static func launchPlayXbox(isolatedProfile: Bool = false) -> Bool {
        guard FileManager.default.isExecutableFile(atPath: chromeExecutable) else {
            return false
        }

        var args = [
            "--app=https://play.xbox.com/fr-fr",
            "--enable-gpu-rasterization",
            "--enable-zero-copy",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
            "--disable-features=CalculateNativeWinOcclusion",
            "--autoplay-policy=no-user-gesture-required",
        ]

        if isolatedProfile {
            let supportDir = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent("Library/Application Support/XPlayZeroChrome")
                .path
            try? FileManager.default.createDirectory(atPath: supportDir, withIntermediateDirectories: true)
            args.append("--user-data-dir=\(supportDir)")
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: chromeExecutable)
        proc.arguments = args
        proc.standardOutput = Pipe()
        proc.standardError = Pipe()
        do {
            try proc.run()
            return true
        } catch {
            return false
        }
    }
}
