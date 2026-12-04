import UIKit
import Capacitor

// MARK: - Extended Display View Controller
open class ExtendedBridgeViewController: CAPBridgeViewController {
    override open var prefersStatusBarHidden: Bool { true }
    // Follows the device's rotation. (The extended display, above, stays landscape.)
    override open var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        UIDevice.current.userInterfaceIdiom == .pad ? .all : .allButUpsideDown
    }
    override open var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .all }

    override open func viewDidLoad() {
        super.viewDidLoad()
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()

        guard let bridge = self.bridge else { return }
        var components = URLComponents(url: bridge.config.serverURL.appendingPathComponent("index.html"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "display", value: "extended")]

        if let targetURL = components?.url {
            self.webView?.load(URLRequest(url: targetURL))
        }
    }
}

// MARK: - Dedicated External Display Scene Delegate
@objc(ExternalDisplaySceneDelegate)
public class ExternalDisplaySceneDelegate: UIResponder, UIWindowSceneDelegate {
    public var window: UIWindow?

    public func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let externalWindow = UIWindow(windowScene: windowScene)
        externalWindow.frame = windowScene.coordinateSpace.bounds
        externalWindow.rootViewController = ExtendedBridgeViewController()
        self.window = externalWindow
        externalWindow.isHidden = false
        externalWindow.makeKeyAndVisible()
    }

    public func sceneDidDisconnect(_ scene: UIScene) {
        self.window?.isHidden = true
        self.window = nil
    }
}


// MARK: - Main Primary Bridge View Controller
@objc(MainBridgeViewController)
open class MainBridgeViewController: CAPBridgeViewController {
    private var displayRegistration: Any?
    
    override open var prefersStatusBarHidden: Bool { true }
    override open var supportedInterfaceOrientations: UIInterfaceOrientationMask { .landscape }
    override open var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation { .landscapeRight }
    override open var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .all }

    override open func viewDidLoad() {
        super.viewDidLoad()
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()

        NotificationCenter.default.addObserver(self, selector: #selector(handleSceneWillConnect(_:)), name: UIScene.willConnectNotification, object: nil)
         #if compiler(>=6.4)
        if #available(iOS 27.0, *) {
           let configuration = UISceneConfiguration(name: "External Display Configuration", sessionRole: .windowExternalDisplayNonInteractive)
            configuration.delegateClass = ExternalDisplaySceneDelegate.self

          let accessory = UISceneAccessory.externalNonInteractive(sceneConfiguration: configuration)
           self.displayRegistration = self.registerSceneAccessory(accessory)
       }
      #endif
        
        activateExternalSessionsIfNeeded()
    }

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        // Register the app's own file plugin here rather than relying on the generated
        // capacitor.config.json (whose packageClassList `npx cap sync` rewrites).
        if bridge?.plugin(withName: "NativeFilePicker") == nil {
            bridge?.registerPluginInstance(NativeFilePicker())
        }
    }

    private func activateExternalSessionsIfNeeded() {
        for session in UIApplication.shared.openSessions {
            if session.role == .windowExternalDisplayNonInteractive  {
                UIApplication.shared.requestSceneSessionActivation(session, userActivity: nil, options: nil, errorHandler: nil)
            }
        }
    }

    @objc private func handleSceneWillConnect(_ notification: Notification) {
        activateExternalSessionsIfNeeded()
    }
}

// MARK: - Primary Scene Delegate
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        // Route any external display connection to ExtendedBridgeViewController
        if session.role == .windowExternalDisplayNonInteractive {
            let externalWindow = UIWindow(windowScene: windowScene)
            externalWindow.frame = windowScene.coordinateSpace.bounds
            externalWindow.rootViewController = ExtendedBridgeViewController()
            self.window = externalWindow
            externalWindow.isHidden = false
            externalWindow.makeKeyAndVisible()
            return
        }

        // Primary Display Window
        let primaryWindow = UIWindow(windowScene: windowScene)
        primaryWindow.frame = windowScene.coordinateSpace.bounds
        // MainBridgeViewController registers the app's NativeFilePicker plugin (see AppDelegate.swift).
        let mainVC = MainBridgeViewController()
        primaryWindow.rootViewController = mainVC
        primaryWindow.makeKeyAndVisible()
        self.window = primaryWindow

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)

                // A pattern that launched the app from Files or the share sheet.
        openFiles(connectionOptions.urlContexts)
    }


    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        openFiles(URLContexts)
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        if scene.session.role == .windowExternalDisplayNonInteractive {
            self.window = nil
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    // Keep the screen on while the app is open: you're cutting, not touching the device. The app
    // uses scenes, so AppDelegate's applicationDidBecomeActive is never called.
    func sceneDidBecomeActive(_ scene: UIScene) {
        UIApplication.shared.isIdleTimerDisabled = true
    }

    func sceneWillResignActive(_ scene: UIScene) {
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func openFiles(_ contexts: Set<UIOpenURLContext>) {
        guard let url = contexts.first(where: { $0.url.isFileURL })?.url else { return }
        NativeFilePicker.openFile(url)
    }

}

