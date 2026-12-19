// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "XPlayZero",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .library(name: "XPlayZeroCore", targets: ["XPlayZeroCore"]),
        .executable(name: "xplay-zero", targets: ["XPlayZeroCLI"]),
        .executable(name: "XPlayZeroMenuBar", targets: ["XPlayZeroMenuBar"]),
    ],
    targets: [
        .target(
            name: "XPlayZeroCore",
            linkerSettings: [
                .linkedFramework("CoreWLAN"),
                .linkedFramework("IOKit"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("Foundation"),
            ]
        ),
        .executableTarget(
            name: "XPlayZeroCLI",
            dependencies: ["XPlayZeroCore"]
        ),
        .executableTarget(
            name: "XPlayZeroMenuBar",
            dependencies: ["XPlayZeroCore"],
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
            ]
        ),
        .testTarget(
            name: "XPlayZeroCoreTests",
            dependencies: ["XPlayZeroCore"]
        ),
    ]
)
