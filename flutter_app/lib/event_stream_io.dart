import 'dart:async';
import 'dart:convert';
import 'dart:io';

Stream<Map<String, dynamic>> subscribeEvents(String baseUrl) {
  final uri = Uri.parse('$baseUrl/api/events/stream');
  final controller = StreamController<Map<String, dynamic>>();
  HttpClient? activeClient;
  Timer? retryTimer;
  var closed = false;

  Future<void> connect() async {
    if (closed || controller.isClosed) return;
    final client = HttpClient();
    activeClient = client;
    var buffer = '';
    try {
      final request = await client.getUrl(uri);
      request.headers.set('Accept', 'text/event-stream');
      final response = await request.close();
      if (response.statusCode != 200) {
        await response.drain<void>();
        throw Exception('HTTP ${response.statusCode}');
      }
      await for (final chunk in response.transform(utf8.decoder)) {
        if (closed || controller.isClosed) break;
        buffer += chunk;
        while (buffer.contains('\n\n')) {
          final end = buffer.indexOf('\n\n');
          final block = buffer.substring(0, end);
          buffer = buffer.substring(end + 2);
          for (final line in block.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            final decoded = jsonDecode(line.substring(6));
            if (decoded is Map && !controller.isClosed) controller.add(Map<String, dynamic>.from(decoded));
          }
        }
      }
    } catch (_) {
      buffer = '';
    } finally {
      client.close();
    }
    if (!closed && !controller.isClosed) {
      retryTimer = Timer(const Duration(seconds: 2), () {
        retryTimer = null;
        connect();
      });
    }
  }

  controller.onCancel = () {
    closed = true;
    retryTimer?.cancel();
    activeClient?.close(force: true);
  };

  connect();
  return controller.stream;
}
