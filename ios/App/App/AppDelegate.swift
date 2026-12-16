import UIKit
import UserNotifications
import Capacitor

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // A push-to-start wake can arrive without a UI scene or a WebView.
        LiveActivityTokenObserver.shared.start()
        return true
    }

    // MARK: - Push bildirimleri (APNs -> Capacitor koprusu)
    // Bu iki metod OLMADAN iOS'un verdigi APNs cihaz tokeni Capacitor
    // PushNotifications eklentisine HIC ulasmaz: JS tarafindaki
    // "registration" olayi tetiklenmez, kayit 20 sn'de zaman asimina
    // ugrar ve cihaz sunucuya kaydedilemez. (Eklentinin resmi iOS
    // kurulum adimi; plugin .capacitorDidRegisterForRemoteNotifications
    // bildirimini dinler.)
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}

// UIKit creates the window and MainViewController from the Main storyboard.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard scene is UIWindowScene else { return }
        self.scene(scene, openURLContexts: connectionOptions.urlContexts)
        for activity in connectionOptions.userActivities {
            self.scene(scene, continue: activity)
        }

        // A notification tap can create the scene before the WebView has loaded.
        if let response = connectionOptions.notificationResponse,
           let controller = window?.rootViewController as? CAPBridgeViewController {
            controller.loadViewIfNeeded()
            controller.bridge?.notificationRouter.userNotificationCenter(
                UNUserNotificationCenter.current(), didReceive: response, withCompletionHandler: {}
            )
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        let app = UIApplication.shared
        for context in URLContexts {
            let url = context.url
            var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
            options[.sourceApplication] = context.options.sourceApplication
            options[.annotation] = context.options.annotation
            _ = ApplicationDelegateProxy.shared.application(app, open: url, options: options)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(
            UIApplication.shared, continue: userActivity, restorationHandler: { _ in }
        )
    }
}
