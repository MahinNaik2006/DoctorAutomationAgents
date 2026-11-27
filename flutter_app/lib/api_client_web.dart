import 'dart:convert';
import 'dart:html' as html;

class ApiResponse {
  ApiResponse(this.body, this.headers);

  final String body;
  final Map<String, String> headers;
}

Future<String> getJson(String url, {Map<String, String> headers = const {}}) async {
  final response = await html.HttpRequest.request(url, method: 'GET', requestHeaders: headers);
  if (response.status != 200) {
    final text = response.responseText ?? '';
    throw Exception(text.isEmpty ? 'HTTP ${response.status}' : text);
  }
  return response.responseText ?? '';
}

Future<String> postJson(String url, Map<String, dynamic> data, {Map<String, String> headers = const {}}) async {
  final response = await postJsonWithHeaders(url, data, headers: headers);
  return response.body;
}

Future<ApiResponse> postJsonWithHeaders(String url, Map<String, dynamic> data, {Map<String, String> headers = const {}}) async {
  final requestHeaders = <String, String>{'Content-Type': 'application/json', ...headers};
  final response = await html.HttpRequest.request(
    url,
    method: 'POST',
    requestHeaders: requestHeaders,
    sendData: jsonEncode(data),
  );
  final body = response.responseText ?? '';
  final status = response.status ?? 0;
  if (status < 200 || status >= 300) {
    throw Exception(body.isEmpty ? 'HTTP $status' : body);
  }
  return ApiResponse(body, const {});
}
