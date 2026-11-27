import 'dart:async';
import 'dart:convert';
import 'dart:html' as html;

Stream<Map<String, dynamic>> subscribeEvents(String baseUrl) {
  final controller = StreamController<Map<String, dynamic>>();
  final source = html.EventSource('$baseUrl/api/events/stream');
  source.onMessage.listen(
    (event) {
      final data = event.data;
      if (data is! String) return;
      final decoded = jsonDecode(data);
      if (decoded is Map) controller.add(Map<String, dynamic>.from(decoded));
    },
    onError: (error) {
      controller.add({'type': 'sync_error', 'payload': {'message': error.toString()}});
    },
  );
  controller.onCancel = () {
    source.close();
    controller.close();
  };
  return controller.stream;
}
