import UIKit
import Capacitor
import UniformTypeIdentifiers

@objc(NativeFilePicker)
public class NativeFilePicker: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "NativeFilePicker"
    public let jsName = "NativeFilePicker"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "create", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise)
    ]

    private var activeCall: CAPPluginCall?
    private var tempFileURL: URL?
    private static let bookmarkPrefix = "pp-bookmark-"

    // MARK: Files opened from outside the app ("Open in Pattern Projector", share sheet)

    /// The loaded plugin, so the scene delegate can hand it files.
    private static weak var shared: NativeFilePicker?
    /// A file that launched the app before the plugin had loaded.
    private static var pendingOpenURL: URL?

    public override func load() {
        NativeFilePicker.shared = self
        if let url = NativeFilePicker.pendingOpenURL {
            NativeFilePicker.pendingOpenURL = nil
            deliverOpenedFile(url)
        }
    }

    /// Called by the scene delegate when the app is asked to open a file.
    static func openFile(_ url: URL) {
        if let plugin = shared {
            plugin.deliverOpenedFile(url)
        } else {
            pendingOpenURL = url
        }
    }

    private func deliverOpenedFile(_ url: URL) {
        do {
            let file = try NativeFilePicker.readFile(url)
            // Retained until the web app adds its listener, so a file that launched the app isn't lost.
            notifyListeners("fileOpened", data: file, retainUntilConsumed: true)
        } catch {
            CAPLog.print("NativeFilePicker: could not read opened file: \(error.localizedDescription)")
        }
    }

    /// Reads a picked or opened file as { name, mimeType, data (base64) } using NSFileCoordinator.
    static func readFile(_ url: URL) throws -> [String: Any] {
        let isSecurityScoped = url.startAccessingSecurityScopedResource()
        defer {
            if isSecurityScoped {
                url.stopAccessingSecurityScopedResource()
            }
        }
        var coordinatorError: NSError?
        var readError: Error?
        var fileData: Data?
        let coordinator = NSFileCoordinator()
        coordinator.coordinate(readingItemAt: url, options: [], error: &coordinatorError) { coordinatedURL in
            do {
                fileData = try Data(contentsOf: coordinatedURL)
            } catch {
                readError = error
            }
        }
        if let err = coordinatorError ?? readError {
            throw err
        }
        guard let data = fileData else {
            throw NSError(domain: "NativeFilePicker", code: -1, userInfo: [NSLocalizedDescriptionKey: "Unable to read file"])
        }
        var mimeType = "application/octet-stream"
        if let utType = UTType(filenameExtension: url.pathExtension) {
            mimeType = utType.preferredMIMEType ?? "application/octet-stream"
        }
        return [
            "name": url.lastPathComponent,
            "mimeType": mimeType,
            "data": data.base64EncodedString()
        ]
    }

    /// Puts back the extension the app asked for, if the saved file's name lost it. The file is already
    /// saved, so if it can't be renamed it's left with the name it has.
    private static func keepExtension(of asked: URL, on url: URL) -> URL {
        let ext = asked.pathExtension
        guard !ext.isEmpty, url.pathExtension.lowercased() != ext.lowercased() else { return url }
        let isSecurityScoped = url.startAccessingSecurityScopedResource()
        defer {
            if isSecurityScoped {
                url.stopAccessingSecurityScopedResource()
            }
        }
        var renamed = url
        var coordinatorError: NSError?
        let coordinator = NSFileCoordinator()
        coordinator.coordinate(
            writingItemAt: url,
            options: .forMoving,
            writingItemAt: url.appendingPathExtension(ext),
            options: [],
            error: &coordinatorError
        ) { from, to in
            do {
                try FileManager.default.moveItem(at: from, to: to)
                coordinator.item(at: from, didMoveTo: to)
                renamed = to
            } catch {
                CAPLog.print("NativeFilePicker: could not rename the saved file: \(error.localizedDescription)")
            }
        }
        return renamed
    }

    private static func saveBookmark(for url: URL) -> String? {
        let isSecurityScoped = url.startAccessingSecurityScopedResource()
        defer {
            if isSecurityScoped {
                url.stopAccessingSecurityScopedResource()
            }
        }
        guard let bookmark = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) else {
            return nil
        }
        let token = bookmarkPrefix + UUID().uuidString
        UserDefaults.standard.set(bookmark, forKey: token)
        return token
    }

    private static func resolveBookmark(token: String) -> URL? {
        guard let bookmark = UserDefaults.standard.data(forKey: token) else { return nil }
        var isStale = false
        guard let url = try? URL(resolvingBookmarkData: bookmark, options: [], relativeTo: nil, bookmarkDataIsStale: &isStale) else {
            return nil
        }
        if isStale, let refreshed = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
            UserDefaults.standard.set(refreshed, forKey: token)
        }
        return url
    }

    @objc func open(_ call: CAPPluginCall) {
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

            let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: false)
            picker.delegate = self
            picker.allowsMultipleSelection = false
            self.bridge?.viewController?.present(picker, animated: true, completion: nil)
        }
    }

    @objc func create(_ call: CAPPluginCall) {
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

                let picker = UIDocumentPickerViewController(forExporting: [fileURL], asCopy: false)
                picker.delegate = self
                self.bridge?.viewController?.present(picker, animated: true, completion: nil)
            } catch {
                self.activeCall = nil
                call.reject("Failed to create temporary file: \(error.localizedDescription)")
            }
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let ref = call.getString("ref"),
              let url = NativeFilePicker.resolveBookmark(token: ref) else {
            call.reject("Missing or invalid file ref")
            return
        }
        do {
            call.resolve(try NativeFilePicker.readFile(url))
        } catch {
            call.reject("Failed to read file: \(error.localizedDescription)")
        }
    }

    @objc func write(_ call: CAPPluginCall) {
        guard let ref = call.getString("ref"),
              let url = NativeFilePicker.resolveBookmark(token: ref),
              let base64String = call.getString("data"),
              let data = Data(base64Encoded: base64String) else {
            call.reject("Missing or invalid file ref or data")
            return
        }

        let isSecurityScoped = url.startAccessingSecurityScopedResource()
        defer {
            if isSecurityScoped {
                url.stopAccessingSecurityScopedResource()
            }
        }

        var coordinatorError: NSError?
        var writeError: Error?
        let coordinator = NSFileCoordinator()
        coordinator.coordinate(writingItemAt: url, options: .forReplacing, error: &coordinatorError) { coordinatedURL in
            do {
                try data.write(to: coordinatedURL, options: .atomic)
            } catch {
                writeError = error
            }
        }
        if let err = coordinatorError ?? writeError {
            call.reject("Failed to write file: \(err.localizedDescription)")
            return
        }
        call.resolve(["lastModified": Int(Date().timeIntervalSince1970 * 1000)])
    }

    @objc func release(_ call: CAPPluginCall) {
        if let ref = call.getString("ref") {
            UserDefaults.standard.removeObject(forKey: ref)
        }
        call.resolve()
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = activeCall else { return }
        activeCall = nil

        if let temp = tempFileURL {
            try? FileManager.default.removeItem(at: temp)
            tempFileURL = nil
            guard let pickedURL = urls.first else {
                call.resolve(["name": temp.lastPathComponent])
                return
            }
            let destURL = NativeFilePicker.keepExtension(of: temp, on: pickedURL)
            var result: [String: Any] = ["name": destURL.lastPathComponent]
            if let ref = NativeFilePicker.saveBookmark(for: destURL) {
                result["ref"] = ref
            }
            call.resolve(result)
            return
        }

        guard let url = urls.first else {
            call.reject("No file chosen")
            return
        }

        do {
            var file = try NativeFilePicker.readFile(url)
            if let ref = NativeFilePicker.saveBookmark(for: url) {
                file["ref"] = ref
            }
            call.resolve(file)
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
        // Keep the screen on: you're cutting, not touching the device, while it projects.
        application.isIdleTimerDisabled = true
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let role = connectingSceneSession.role
        let roleName = role.rawValue

        if role == .windowExternalDisplayNonInteractive {
            let config = UISceneConfiguration(name: "External Display Configuration", sessionRole: role)
            config.delegateClass = ExternalDisplaySceneDelegate.self
            return config
        } else if roleName.contains("External") {
            let config = UISceneConfiguration(name: "External Display Interactive Configuration", sessionRole: role)
            config.delegateClass = ExternalDisplaySceneDelegate.self
            return config
        }

        let config = UISceneConfiguration(name: "Default Configuration", sessionRole: role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
