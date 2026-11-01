import UIKit
import Capacitor
import UniformTypeIdentifiers

@objc(MainViewController)
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(NativeFilePicker())
    }
}

@objc(NativeFilePicker)
public class NativeFilePicker: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "NativeFilePicker"
    public let jsName = "NativeFilePicker"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveFile", returnType: CAPPluginReturnPromise)
    ]

    private var activeCall: CAPPluginCall?
    private var tempFileURL: URL?

    @objc func pickFile(_ call: CAPPluginCall) {
        activeCall = call
        tempFileURL = nil

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            var types: [UTType] = [.pdf, .png, .jpeg]
            if let svg = UTType(filenameExtension: "svg") {
                types.append(svg)
            } else if let svgMime = UTType(mimeType: "image/svg+xml") {
                types.append(svgMime)
            }
            if let webp = UTType(filenameExtension: "webp") {
                types.append(webp)
            }

            let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
            picker.delegate = self
            picker.allowsMultipleSelection = false
            self.bridge?.viewController?.present(picker, animated: true, completion: nil)
        }
    }

    @objc func saveFile(_ call: CAPPluginCall) {
        guard let name = call.getString("name"),
              let base64String = call.getString("data") else {
            call.reject("Missing file name or data")
            return
        }

        guard let data = Data(base64Encoded: base64String) else {
            call.reject("Invalid base64 data")
            return
        }

        activeCall = call

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            do {
                let tempDir = FileManager.default.temporaryDirectory
                let fileURL = tempDir.appendingPathComponent(name)
                try data.write(to: fileURL)
                self.tempFileURL = fileURL

                let picker = UIDocumentPickerViewController(forExporting: [fileURL], asCopy: true)
                picker.delegate = self
                self.bridge?.viewController?.present(picker, animated: true, completion: nil)
            } catch {
                self.activeCall = nil
                call.reject("Failed to create temporary file: \(error.localizedDescription)")
            }
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = activeCall else { return }
        activeCall = nil

        if let temp = tempFileURL {
            try? FileManager.default.removeItem(at: temp)
            tempFileURL = nil
            call.resolve([
                "success": true,
                "url": urls.first?.absoluteString ?? ""
            ])
            return
        }

        guard let url = urls.first else {
            call.reject("No file chosen")
            return
        }

        let isSecurityScoped = url.startAccessingSecurityScopedResource()
        defer {
            if isSecurityScoped {
                url.stopAccessingSecurityScopedResource()
            }
        }

        do {
            let fileData = try Data(contentsOf: url)
            let base64 = fileData.base64EncodedString()
            let name = url.lastPathComponent
            var mimeType = "application/octet-stream"

            if let utType = UTType(filenameExtension: url.pathExtension) {
                mimeType = utType.preferredMIMEType ?? "application/octet-stream"
            }

            call.resolve([
                "name": name,
                "mimeType": mimeType,
                "data": base64
            ])
        } catch {
            call.reject("Failed to read file: \(error.localizedDescription)")
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        if let temp = tempFileURL {
            try? FileManager.default.removeItem(at: temp)
            tempFileURL = nil
        }
        activeCall?.reject("User cancelled file selection")
        activeCall = nil
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
