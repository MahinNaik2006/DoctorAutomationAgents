import 'event_stream_io.dart' if (dart.library.html) 'event_stream_web.dart';

Stream<Map<String, dynamic>> backendEventStream(String baseUrl) => subscribeEvents(baseUrl);
