import 'dart:html' as html;

const String apiBase = 'http://127.0.0.1:8000';

String _clean(String number) => number.replaceAll(RegExp(r'[^0-9+]'), '');

Future<bool> dialNumber(String number) async {
  html.window.open('tel:${_clean(number)}', '_blank');
  return true;
}

Future<bool> sendSms(String number, String body) async {
  html.window.open('sms:${_clean(number)}?body=${Uri.encodeComponent(body)}', '_blank');
  return true;
}

Future<bool> speak(String text, String language) async {
  return false;
}

Stream<Map<String, dynamic>> speechEvents() => Stream<Map<String, dynamic>>.empty();

Future<bool> startSpeech(String language) async => false;

Future<bool> stopSpeech() async => false;
