import 'package:flutter/services.dart';

const MethodChannel _channel = MethodChannel('medibook/actions');
const MethodChannel _speechChannel = MethodChannel('medibook/speech');
const EventChannel _speechEventsChannel = EventChannel('medibook/speech_events');
const String apiBase = 'http://127.0.0.1:8000';

String _clean(String number) => number.replaceAll(RegExp(r'[^0-9+]'), '');

Future<bool> dialNumber(String number) async {
  try {
    final result = await _channel.invokeMethod<bool>('dial', {'number': _clean(number)});
    return result ?? false;
  } on MissingPluginException {
    return false;
  }
}

Future<bool> sendSms(String number, String body) async {
  try {
    final result = await _channel.invokeMethod<bool>('sms', {'number': _clean(number), 'body': body});
    return result ?? false;
  } on MissingPluginException {
    return false;
  }
}

Future<bool> speak(String text, String language) async {
  try {
    final result = await _channel.invokeMethod<bool>('speak', {'text': text, 'language': language});
    return result ?? false;
  } on MissingPluginException {
    return false;
  }
}

Stream<Map<String, dynamic>> speechEvents() {
  return _speechEventsChannel.receiveBroadcastStream().map((event) => Map<String, dynamic>.from(event as Map));
}

Future<bool> startSpeech(String language) async {
  try {
    final result = await _speechChannel.invokeMethod<bool>('start', {'language': language});
    return result ?? false;
  } on MissingPluginException {
    return false;
  }
}

Future<bool> stopSpeech() async {
  try {
    final result = await _speechChannel.invokeMethod<bool>('stop');
    return result ?? false;
  } on MissingPluginException {
    return false;
  }
}
