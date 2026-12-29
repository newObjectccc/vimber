package dev.peterpeng.vimcanvas.pocket

import android.app.Activity
import android.content.Intent
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.view.WindowManager
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class PairingArgs { var value: String? = null }

@InvokeArg
class PageArgs {
    lateinit var url: String
    var language: String = "en"
}

@TauriPlugin
class PocketVaultPlugin(private val owner: Activity) : Plugin(owner) {
    @Command
    fun transferActive(invoke: Invoke) {
        val active = invoke.getArgs().getBoolean("active")
        owner.runOnUiThread {
            val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            if (active) owner.window.addFlags(flag) else owner.window.clearFlags(flag)
            invoke.resolve()
        }
    }

    private fun packageFile(invoke: Invoke): File {
        val source = File(invoke.getArgs().getString("path")).canonicalFile
        check(source.parentFile?.parentFile == File(owner.cacheDir, "pocket-incoming").canonicalFile)
        check(source.isFile && source.extension.equals("apk", ignoreCase = true))
        return source
    }

    @Command
    fun saveApk(invoke: Invoke) {
        owner.runOnUiThread {
            try {
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "application/vnd.android.package-archive"
                    putExtra(Intent.EXTRA_TITLE, packageFile(invoke).name)
                }
                startActivityForResult(invoke, intent, "saveResult")
            } catch (_: Exception) {
                invoke.reject("Cannot choose a destination")
            }
        }
    }

    @ActivityCallback
    fun saveResult(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.resolveObject(false)
            return
        }
        // Copy on a worker thread. No storage or package installation permission.
        Thread {
            try {
                val uri = checkNotNull(result.data?.data)
                check(uri.scheme == "content")
                val source = packageFile(invoke)
                source.inputStream().use { input ->
                    checkNotNull(owner.contentResolver.openOutputStream(uri, "wt")).use { output ->
                        check(input.copyTo(output, 64 * 1024) == source.length())
                    }
                }
                invoke.resolveObject(true)
            } catch (_: Exception) {
                invoke.reject("Cannot export package")
            }
        }.start()
    }

    @Command
    fun openWebPage(invoke: Invoke) {
        val args = invoke.parseArgs(PageArgs::class.java)
        owner.runOnUiThread {
            try {
                showWebPage(owner, args.url, args.language)
                invoke.resolve()
            } catch (_: Exception) {
                invoke.reject("Cannot open page")
            }
        }
    }

    private val store get() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private val file get() = AtomicFile(File(owner.noBackupFilesDir, "paired-mac"))
    private val alias = "vim-canvas-pocket-v1"

    private fun key(create: Boolean): SecretKey {
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create)
        val spec = KeyGenParameterSpec.Builder(alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply { init(spec) }.generateKey()
    }

    @Command
    @Synchronized
    fun loadPairing(invoke: Invoke) {
        try {
            val reply = JSObject()
            if (file.baseFile.exists()) {
                val data = file.readFully()
                check(data.size in 29..4124)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, data, 0, 12))
                reply.put("value", String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8))
            }
            invoke.resolve(reply)
        } catch (e: Exception) {
            invoke.reject("Pairing storage unavailable")
        }
    }

    @Command
    @Synchronized
    fun savePairing(invoke: Invoke) {
        try {
            val value = invoke.parseArgs(PairingArgs::class.java).value
            if (value == null) {
                file.delete()
                store.deleteEntry(alias)
            } else {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key(true))
                check(cipher.iv.size == 12)
                val data = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
                val atomic = file
                val out = atomic.startWrite()
                try {
                    out.write(data)
                    atomic.finishWrite(out)
                } catch (e: Exception) {
                    atomic.failWrite(out)
                    throw e
                }
            }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("Pairing storage unavailable")
        }
    }
}
