import Foundation
import LocalAuthentication

// Only an OS verdict crosses the process boundary. Never read a password or biometric.
let context = LAContext()
var error: NSError?
guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { exit(1) }
if CommandLine.arguments.dropFirst().first == "probe" { print("ok"); exit(0) }
guard CommandLine.arguments.count == 3, CommandLine.arguments[1] == "verify" else { exit(1) }
context.touchIDAuthenticationAllowableReuseDuration = 0
context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: CommandLine.arguments[2]) { success, _ in
    DispatchQueue.main.async {
        if success { print("ok") }
        exit(success ? 0 : 1)
    }
}
RunLoop.main.run()
