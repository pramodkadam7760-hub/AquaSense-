package expo.modules.aquasensewifi

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiNetworkSpecifier
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Joins the controller's setup hotspot (AquaSense-XXXXXX) from inside the app and sends the app's
// traffic over it, so the app can reach http://192.168.4.1 although that Wi-Fi has no internet.
// Android 10+ (WifiNetworkSpecifier): Android asks the user once; no location permission needed.
// disconnect() gives the phone back its normal Wi-Fi / mobile data.
class AquaSenseWifiModule : Module() {
  private var callback: ConnectivityManager.NetworkCallback? = null

  private val connectivity: ConnectivityManager
    get() = requireNotNull(appContext.reactContext)
      .getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

  private fun release() {
    val cm = connectivity
    cm.bindProcessToNetwork(null)
    callback?.let { runCatching { cm.unregisterNetworkCallback(it) } }
    callback = null
  }

  override fun definition() = ModuleDefinition {
    Name("AquaSenseWifi")

    Function("isSupported") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
    }

    AsyncFunction("connect") { ssid: String, password: String, timeoutMs: Int, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise.reject("E_UNSUPPORTED", "Android 10 or newer is needed", null)
        return@AsyncFunction
      }
      release()
      val specifier = WifiNetworkSpecifier.Builder()
        .setSsid(ssid)
        .setWpa2Passphrase(password)
        .build()
      val request = NetworkRequest.Builder()
        .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
        .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        .setNetworkSpecifier(specifier)
        .build()
      var settled = false
      val cb = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
          connectivity.bindProcessToNetwork(network)
          if (!settled) {
            settled = true
            promise.resolve(true)
          }
        }

        override fun onUnavailable() {
          callback = null
          if (!settled) {
            settled = true
            promise.reject("E_UNAVAILABLE", "Could not join $ssid", null)
          }
        }

        override fun onLost(network: Network) {
          if (connectivity.boundNetworkForProcess == network) connectivity.bindProcessToNetwork(null)
        }
      }
      callback = cb
      connectivity.requestNetwork(request, cb, timeoutMs)
    }

    AsyncFunction("disconnect") {
      release()
    }

    OnDestroy {
      runCatching { release() }
    }
  }
}
