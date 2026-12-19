import XCTest
@testable import XPlayZeroCore

final class XPlayZeroCoreTests: XCTestCase {
    func testBridgeSecurityAllowsOnlyLoopbackAndChromeExtensionOrigin() {
        XCTAssertTrue(LocalBridgeServer.isRequestAllowed(host: "127.0.0.1:47891", origin: nil))
        XCTAssertTrue(LocalBridgeServer.isRequestAllowed(host: "localhost:47891", origin: "chrome-extension://abcdefghijklmnop"))
        XCTAssertFalse(LocalBridgeServer.isRequestAllowed(host: "evil.example:47891", origin: nil))
        XCTAssertFalse(LocalBridgeServer.isRequestAllowed(host: "127.0.0.1:47891", origin: "https://evil.example"))
    }

    func testStunXorMappedAddressIpv4Parser() {
        // Simulated STUN Binding Response (0x0101) with XOR-MAPPED-ADDRESS 203.0.113.5:51234
        // Magic cookie: 21 12 A4 42
        // 51234 (0xC822) ^ 0x2112 = 0xE930
        // 203.0.113.5 ^ 21.12.A4.42 = E2.12.D5.47
        let txId = [UInt8](repeating: 0x11, count: 12)
        var packet: [UInt8] = [
            0x01, 0x01, // Binding Success
            0x00, 0x0C, // Length = 12
            0x21, 0x12, 0xA4, 0x42,
        ]
        packet.append(contentsOf: txId)
        packet.append(contentsOf: [
            0x00, 0x20, // XOR-MAPPED-ADDRESS
            0x00, 0x08, // Attr len = 8
            0x00, 0x01, // IPv4
            0xE9, 0x30, // XOR port
            0xEA, 0x12, 0xD5, 0x47, // XOR IP (203.0.113.5 ^ 21.12.A4.42)
        ])

        let parsed = NetworkDoctor.parseStunXorMappedAddress(packet, txId: txId)
        XCTAssertEqual(parsed?.0, "203.0.113.5")
        XCTAssertEqual(parsed?.1, 51234)
    }

    func testQuickInterfaceSnapshotReturnsValidType() {
        let snap = NetworkDoctor.quickInterfaceSnapshot()
        XCTAssertFalse(snap.type.isEmpty)
    }
}
