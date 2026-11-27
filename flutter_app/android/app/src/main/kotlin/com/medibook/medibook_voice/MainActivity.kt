package com.medibook.medibook_voice

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.util.Locale

class MainActivity : FlutterActivity() {
  private val actionChannel = "medibook/actions"
  private val speechChannel = "medibook/speech"
  private val speechEventsChannel = "medibook/speech_events"
  private val recordRequest = 1001

  private var tts: TextToSpeech? = null
  private var recognizer: SpeechRecognizer? = null
  private var events: EventChannel.EventSink? = null
  private var pendingLanguage = "en-US"

  override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
    super.configureFlutterEngine(flutterEngine)
    val messenger = flutterEngine.dartExecutor.binaryMessenger

    MethodChannel(messenger, actionChannel).setMethodCallHandler { call, result ->
      when (call.method) {
        "dial" -> {
          val number = call.argument<String>("number").orEmpty()
          startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number")))
          result.success(true)
        }
        "sms" -> {
          val number = call.argument<String>("number").orEmpty()
          val body = call.argument<String>("body").orEmpty()
          val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("sms:$number"))
          intent.putExtra("sms_body", body)
          startActivity(intent)
          result.success(true)
        }
        "speak" -> {
          val text = call.argument<String>("text").orEmpty()
          val language = call.argument<String>("language") ?: "en"
          tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
              tts?.setLanguage(locale(language))
              tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "medibook-voice")
              result.success(true)
            } else {
              result.error("TTS_ERROR", "Text to speech unavailable", null)
            }
          }
        }
        else -> result.notImplemented()
      }
    }

    MethodChannel(messenger, speechChannel).setMethodCallHandler { call, result ->
      when (call.method) {
        "start" -> {
          pendingLanguage = languageTag(call.argument<String>("language"))
          if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            startListening()
          } else {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), recordRequest)
          }
          result.success(true)
        }
        "stop" -> {
          recognizer?.stopListening()
          result.success(true)
        }
        else -> result.notImplemented()
      }
    }

    EventChannel(messenger, speechEventsChannel).setStreamHandler(object : EventChannel.StreamHandler {
      override fun onListen(arguments: Any?, sink: EventChannel.EventSink) {
        events = sink
      }

      override fun onCancel(arguments: Any?) {
        events = null
        recognizer?.stopListening()
      }
    })
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == recordRequest) {
      if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
        startListening()
      } else {
        events?.error("MIC_DENIED", "Microphone permission denied", null)
      }
    }
  }

  private fun startListening() {
    if (recognizer == null) {
      recognizer = SpeechRecognizer.createSpeechRecognizer(this)
      recognizer?.setRecognitionListener(object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) = emit("ready", "")
        override fun onBeginningOfSpeech() = emit("begin", "")
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = emit("end", "")
        override fun onError(error: Int) = emit("error", error.toString())
        override fun onResults(results: Bundle?) {
          val text = firstText(results)
          if (text.isNotEmpty()) emit("final", text)
        }
        override fun onPartialResults(partialResults: Bundle?) {
          val text = firstText(partialResults)
          if (text.isNotEmpty()) emit("partial", text)
        }
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
      })
    }
    recognizer?.startListening(recognitionIntent())
  }

  private fun recognitionIntent(): Intent {
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, pendingLanguage)
    intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
    intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
    return intent
  }

  private fun firstText(results: Bundle?): String {
    return results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
  }

  private fun emit(type: String, text: String) {
    events?.success(mapOf("type" to type, "text" to text))
  }

  private fun locale(language: String): Locale = when (language) {
    "hi" -> Locale("hi", "IN")
    "kn" -> Locale("kn", "IN")
    else -> Locale.ENGLISH
  }

  private fun languageTag(language: String?): String = when (language) {
    "hi" -> "hi-IN"
    "kn" -> "kn-IN"
    else -> "en-US"
  }

  override fun onDestroy() {
    recognizer?.destroy()
    tts?.shutdown()
    super.onDestroy()
  }
}
