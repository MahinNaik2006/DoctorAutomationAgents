import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import 'api_client.dart' if (dart.library.html) 'api_client_web.dart';
import 'backend_events.dart';
import 'platform_channels.dart' if (dart.library.html) 'platform_channels_web.dart';

void main() => runApp(const MediBookApp());

const Color orange = Color(0xFFFF7A1A);
const Color black = Color(0xFF0B0B0B);

const Map<String, Map<String, String>> uiText = {
  'en': {
    'doctors': 'Doctors by profession',
    'call': 'Call doctor',
    'sms': 'Send SMS',
    'ai': 'AI phone assistant',
    'hint': 'Speak or type your request...',
    'status': 'Status',
    'sync': 'Live sync',
    'backend': 'Backend URL',
    'phone': 'Your mobile number',
    'phoneError': 'Enter a 10-digit mobile number to book.',
    'next': 'Next opening',
    'send': 'Send to AI',
    'liveStart': 'Start live talk',
    'liveStop': 'Stop live talk',
    'listening': 'Listening...',
    'sos': 'SOS 112',
    'book': 'Book first slot',
    'bookSlot': 'Book selected slot',
    'booking': 'Booking...',
    'myAppts': 'My appointments',
    'noAppts': 'No appointments yet',
    'cancel': 'Cancel',
    'refresh': 'Refresh',
    'login': 'Doctor login',
    'email': 'Email',
    'password': 'Password',
    'loginBtn': 'Sign in',
    'guest': 'Continue as guest',
    'logout': 'Sign out',
    'appointments': 'Appointments',
    'reports': 'Reports',
    'noReports': 'No reports yet',
    'needLogin': 'Sign in to see your reports',
    'signedIn': 'Signed in',
  },
  'hi': {
    'doctors': 'पेशेवर के अनुसार डॉक्टर',
    'call': 'डॉक्टर को कॉल करें',
    'sms': 'SMS भेजें',
    'ai': 'AI फ़ोन सहायक',
    'hint': 'अपना अनुरोध बोलें या लिखें...',
    'status': 'स्थिति',
    'sync': 'लाइव सिंक',
    'backend': 'बैकएंड URL',
    'phone': 'आपका मोबाइल नंबर',
    'phoneError': 'बुकिंग के लिए 10 अंकों का मोबाइल नंबर दर्ज करें।',
    'next': 'अगला खुला समय',
    'send': 'AI को भेजें',
    'liveStart': 'लाइव बातचीत शुरू करें',
    'liveStop': 'लाइव बातचीत रोकें',
    'listening': 'सुन रहा हूँ...',
    'sos': 'SOS 112',
    'book': 'पहला स्लॉट बुक करें',
    'bookSlot': 'चुना हुआ स्लॉट बुक करें',
    'booking': 'बुकिंग...',
    'myAppts': 'मेरे अपॉइंटमेंट',
    'noAppts': 'अभी कोई अपॉइंटमेंट नहीं',
    'cancel': 'रद्द करें',
    'refresh': 'रिफ़्रेश',
    'login': 'डॉक्टर लॉगिन',
    'email': 'ईमेल',
    'password': 'पासवर्ड',
    'loginBtn': 'साइन इन',
    'guest': 'अतिथि के रूप में जारी रखें',
    'logout': 'साइन आउट',
    'appointments': 'अपॉइंटमेंट',
    'reports': 'रिपोर्ट',
    'noReports': 'अभी कोई रिपोर्ट नहीं',
    'needLogin': 'रिपोर्ट देखने के लिए साइन इन करें',
    'signedIn': 'साइन इन हो गया',
  },
  'kn': {
    'doctors': 'ವೃತ್ತಿಯನ್ವಯ ವೈದ್ಯರು',
    'call': 'ವೈದ್ಯರಿಗೆ ಕರೆ',
    'sms': 'SMS ಕಳುಹಿಸಿ',
    'ai': 'AI ಫೋನ್ ಸಹಾಯಕ',
    'hint': 'ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ಹೇಳಿ ಅಥವಾ ಬರೆಯ್ಯಿರಿ...',
    'status': 'ಸ್ಥಿತಿ',
    'sync': 'ಲೈವ್ ಸಿಂಕ್',
    'backend': 'ಬ್ಯಾಕೆಂಡ್ URL',
    'phone': 'ನಿಮ್ಮ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ',
    'phoneError': 'ಬುಕಿಂಗ್\u200Cಗೆ 10 ಅಂಕಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ನಮೂದಿಸಿ.',
    'next': 'ಮುಂದಿನ ಲಭ್ಯತೆ',
    'send': 'AI ಗೆ ಕಳುಹಿಸಿ',
    'liveStart': 'ಲೈವ್ ಮಾತುಕತೆ ಪ್ರಾರಂಭಿಸಿ',
    'liveStop': 'ಲೈವ್ ಮಾತುಕತೆ ನಿಲ್ಲಿಸಿ',
    'listening': 'ಕೇಳುತ್ತಿದೆ...',
    'sos': 'SOS 112',
    'book': 'ಮೊದಲ ಸ್ಲಾಟ್ ಬುಕ್ ಮಾಡಿ',
    'bookSlot': 'ಆಯ್ಕೆ ಮಾಡಿದ ಸ್ಲಾಟ್ ಬುಕ್ ಮಾಡಿ',
    'booking': 'ಬುಕ್ ಮಾಡಲಾಗುತ್ತಿದೆ...',
    'myAppts': 'ನನ್ನ ಅಪಾಯಿಂಟ್ಮೆಂಟ್\u200Cಗಳು',
    'noAppts': 'ಇನ್ನೂ ಅಪಾಯಿಂಟ್ಮೆಂಟ್ ಇಲ್ಲ',
    'cancel': 'ರದ್ದುಮಾಡಿ',
    'refresh': 'ರಿಫ್ರೆಶ್',
    'login': 'ವೈದ್ಯರ ಲಾಗಿನ್',
    'email': 'ಇಮೇಲ್',
    'password': 'ಪಾಸ್\u200Cವರ್ಡ್',
    'loginBtn': 'ಸೈನ್ ಇನ್',
    'guest': 'ಅತಿಥಿಯಾಗಿ ಮುಂದುವರಿಯಿರಿ',
    'logout': 'ಸೈನ್ ಔಟ್',
    'appointments': 'ಅಪಾಯಿಂಟ್ಮೆಂಟ್\u200Cಗಳು',
    'reports': 'ವರದಿಗಳು',
    'noReports': 'ಇನ್ನೂ ವರದಿಗಳಿಲ್ಲ',
    'needLogin': 'ವರದಿಗಳನ್ನು ನೋಡಲು ಸೈನ್ ಇನ್ ಮಾಡಿ',
    'signedIn': 'ಸೈನ್ ಇನ್ ಆಗಿದೆ',
  },
};

const Map<String, List<String>> quickPrompts = {
  'en': ['Check available slots', 'Book at 10:30', 'Book between 2 and 4', 'Fever'],
  'hi': ['उपलब्ध स्लॉट बताएं', '10:30 पर बुक करें', '2 से 4 के बीच बुक करें', 'बुखार'],
  'kn': ['ಲಭ್ಯವಿರುವ ಸ್ಲಾಟ್ ತೋರಿಸಿ', '10:30 ಕ್ಕೆ ಬುಕ್ ಮಾಡಿ', '2 ರಿಂದ 4 ರ ನಡುವೆ ಬುಕ್ ಮಾಡಿ', 'ಜ್ವರ'],
};

int? _parseClockText(String text) {
  final pattern = RegExp(r'\b(\d{1,2})(?::|\.| )?([0-5]\d)?\s*(am|pm)?\b', caseSensitive: false);
  for (final match in pattern.allMatches(text)) {
    var hour = int.tryParse(match.group(1)!) ?? -1;
    final minute = int.tryParse(match.group(2) ?? '0') ?? 0;
    final period = match.group(3)?.toLowerCase();
    if (hour < 0 || hour > 23 || minute > 59) continue;
    if (period != null) {
      hour = hour % 12;
      if (period == 'pm') hour += 12;
    }
    return hour * 60 + minute;
  }
  return null;
}

int _slotMinutes(String slot) {
  final parts = slot.trim().split(RegExp(r'[:.]'));
  return (int.tryParse(parts.first) ?? 0) * 60 + (int.tryParse(parts.length > 1 ? parts[1] : '0') ?? 0);
}

String? _firstSlotInRange(List<String> slots, int start, int end) {
  for (final slot in slots) {
    final minutes = _slotMinutes(slot);
    if (minutes >= start && minutes <= end) return slot;
  }
  return null;
}

String? _nearestSlot(List<String> slots, int target) {
  if (slots.isEmpty) return null;
  var best = slots.first;
  var distance = (_slotMinutes(best) - target).abs();
  for (final slot in slots.skip(1)) {
    final nextDistance = (_slotMinutes(slot) - target).abs();
    if (nextDistance < distance) {
      best = slot;
      distance = nextDistance;
    }
  }
  return best;
}

String? pickRequestedSlot(String utterance, List<String> slots) {
  if (slots.isEmpty) return null;
  final text = utterance.toLowerCase();
  if (text.contains(RegExp(r'\b(first|early|earliest|next|पहला|पहले|ಮೊದಲು|ಮೊದಲ)\b'))) return slots.first;
  if (text.contains(RegExp(r'\b(last|latest|late|अंतिम|ಕೊನೆಯ)\b'))) return slots.last;

  final range = RegExp(r'\b(?:between|from)\s+(.+?)\s+(?:and|to)\s+(.+)', caseSensitive: false).firstMatch(text);
  if (range != null) {
    var startText = range.group(1)!;
    var endText = range.group(2)!;
    var start = _parseClockText(startText);
    var end = _parseClockText(endText);
    if (start != null && end != null) {
      final hasPeriod = startText.contains(RegExp(r'am|pm')) || endText.contains(RegExp(r'am|pm'));
      if (!hasPeriod && start < 8 * 60 && end < 8 * 60) {
        start += 12 * 60;
        end += 12 * 60;
      }
      if (end < start) end += 12 * 60;
      final inRange = _firstSlotInRange(slots, start, end);
      if (inRange != null) return inRange;
    }
  }

  final after = RegExp(r'\b(?:after|from)\s+(.+)', caseSensitive: false).firstMatch(text);
  if (after != null) {
    final target = _parseClockText(after.group(1)!);
    if (target != null) {
      final inRange = _firstSlotInRange(slots, target, 24 * 60);
      if (inRange != null) return inRange;
    }
  }

  final before = RegExp(r'\bbefore\s+(.+)', caseSensitive: false).firstMatch(text);
  if (before != null) {
    final target = _parseClockText(before.group(1)!);
    if (target != null) {
      final inRange = _firstSlotInRange(slots, 0, target);
      if (inRange != null) return inRange;
    }
  }

  final daypart = <RegExp, List<int>>{
    RegExp(r'morning|सुबह|ಬೆಳಿಗ್ಗೆ'): [5 * 60, 12 * 60],
    RegExp(r'afternoon|दोपहर|ಮಧ್ಯಾಹ್ನ'): [12 * 60, 17 * 60],
    RegExp(r'evening|शाम|ಸಂಜೆ'): [17 * 60, 21 * 60],
  };
  for (final entry in daypart.entries) {
    if (text.contains(entry.key)) {
      final inRange = _firstSlotInRange(slots, entry.value[0], entry.value[1]);
      if (inRange != null) return inRange;
    }
  }

  final target = _parseClockText(text);
  if (target != null) return _nearestSlot(slots, target);
  return slots.first;
}

class MediBookApp extends StatelessWidget {
  const MediBookApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'MediBook Voice',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(seedColor: orange, brightness: Brightness.dark),
        scaffoldBackgroundColor: black,
      ),
      home: const VoiceHome(),
    );
  }
}

class VoiceHome extends StatefulWidget {
  const VoiceHome({super.key});

  @override
  State<VoiceHome> createState() => _VoiceHomeState();
}

class _Doctor {
  _Doctor(this.id, this.name, this.specialty, this.phone);

  final String id;
  final String name;
  final String specialty;
  final String phone;

  factory _Doctor.fromJson(Map<String, dynamic> json) {
    return _Doctor(
      json['id']?.toString() ?? '',
      json['name']?.toString() ?? 'Doctor',
      json['specialty']?.toString() ?? '',
      json['phone']?.toString() ?? '',
    );
  }
}

class _ChatLine {
  _ChatLine(this.mine, this.text);

  final bool mine;
  final String text;
}

class _VoiceHomeState extends State<VoiceHome> {
  final TextEditingController _baseController = TextEditingController(text: apiBase);
  final TextEditingController _phoneController = TextEditingController();
  final TextEditingController _inputController = TextEditingController();
  final TextEditingController _emailController = TextEditingController(text: 'arjun.nair@northstar.demo');
  final TextEditingController _passwordController = TextEditingController(text: 'Demo@12345');
  final FocusNode _phoneFocus = FocusNode();
  final List<_ChatLine> _chat = [];
  StreamSubscription<Map<String, dynamic>>? _speechSubscription;
  StreamSubscription<Map<String, dynamic>>? _eventSubscription;

  String _language = 'en';
  String _status = 'Ready';
  String _syncStatus = 'connecting';
  String _syncMessage = 'Waiting for website updates';
  String _partialText = '';
  String _sessionCookie = '';
  String _loginError = '';
  String _doctorName = '';
  bool _busy = false;
  bool _bookingBusy = false;
  bool _liveMode = false;
  bool _listening = false;
  bool _showLogin = true;
  bool _loginBusy = false;
  int _tab = 0;
  bool _reportsLoading = false;
  List<_Doctor> _doctors = [];
  List<Map<String, dynamic>> _appointments = [];
  List<Map<String, dynamic>> _reports = [];
  Map<String, dynamic> _reportSummary = {};
  _Doctor? _selected;
  Map<String, dynamic>? _reply;
  String _selectedSlot = '';
  String _lastRequest = '';

  String get _base => _baseController.text.trim().replaceAll(RegExp(r'/$'), '');
  Map<String, String> get _t => uiText[_language]!;
  Map<String, String> get _authHeaders => _sessionCookie.isEmpty ? const {} : {'Cookie': _sessionCookie.split(';').first};

  Future<void> _login() async {
    if (_loginBusy) return;
    setState(() {
      _loginBusy = true;
      _loginError = '';
    });
    try {
      final response = await postJsonWithHeaders('$_base/api/portal/doctor/login', {
        'clinicId': '',
        'email': _emailController.text.trim(),
        'password': _passwordController.text,
      });
      final decoded = jsonDecode(response.body) as Map<String, dynamic>;
      final cookie = response.headers['set-cookie'] ?? '';
      if (cookie.isEmpty) throw Exception('Session cookie missing');
      final user = decoded['user'] as Map<String, dynamic>? ?? {};
      if (!mounted) return;
      setState(() {
        _sessionCookie = cookie;
        _doctorName = user['name']?.toString() ?? 'Doctor';
        _showLogin = false;
        _tab = 2;
        _status = '${_t['signedIn']!}: $_doctorName';
      });
      await _loadReports();
      await speak('Signed in as $_doctorName', _language);
    } catch (error) {
      if (mounted) setState(() => _loginError = error.toString());
    } finally {
      if (mounted) setState(() => _loginBusy = false);
    }
  }

  Future<void> _loadReports() async {
    if (_sessionCookie.isEmpty) return;
    setState(() => _reportsLoading = true);
    try {
      final decoded = jsonDecode(await getJson('$_base/api/portal/doctor/reports', headers: _authHeaders)) as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _reports = (decoded['reports'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
        _reportSummary = Map<String, dynamic>.from(decoded['summary'] as Map? ?? {});
      });
    } catch (error) {
      if (mounted) setState(() => _loginError = error.toString());
    } finally {
      if (mounted) setState(() => _reportsLoading = false);
    }
  }

  void _logout() {
    setState(() {
      _sessionCookie = '';
      _doctorName = '';
      _reports = [];
      _reportSummary = {};
      _showLogin = true;
      _tab = 0;
      _status = 'Ready';
    });
  }

  String _normalizedPhone() {
    var digits = _phoneController.text.replaceAll(RegExp(r'\D'), '');
    if (digits.length == 13 && digits.startsWith('091')) digits = digits.substring(3);
    if (digits.length == 12 && digits.startsWith('091')) digits = digits.substring(3);
    if (digits.length == 12 && digits.startsWith('91')) digits = digits.substring(2);
    if (digits.length == 11 && digits.startsWith('0')) digits = digits.substring(1);
    return digits;
  }

  bool _requirePhone() {
    if (_normalizedPhone().length == 10) return true;
    final message = _t['phoneError']!;
    if (mounted) {
      setState(() => _status = message);
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        SnackBar(content: Text(message), backgroundColor: Colors.redAccent),
      );
      _phoneFocus.requestFocus();
      speak(message, _language);
    }
    return false;
  }

  @override
  void initState() {
    super.initState();
    _speechSubscription = speechEvents().listen(
      _handleSpeechEvent,
      onError: (error) {
        if (mounted) setState(() => _status = 'Mic error: $error');
      },
    );
    _subscribeEvents();
    _loadDoctors();
  }

  @override
  void dispose() {
    _speechSubscription?.cancel();
    _eventSubscription?.cancel();
    stopSpeech();
    _baseController.dispose();
    _phoneController.dispose();
    _inputController.dispose();
    _emailController.dispose();
    _passwordController.dispose();
    _phoneFocus.dispose();
    super.dispose();
  }

  Future<void> _loadDoctors() async {
    setState(() {
      _busy = true;
      _status = 'Loading doctors...';
    });
    try {
      final decoded = jsonDecode(await getJson('$_base/api/voice/doctors')) as Map<String, dynamic>;
      final list = (decoded['doctors'] as List<dynamic>? ?? [])
          .map((item) => _Doctor.fromJson(item as Map<String, dynamic>))
          .toList();
      if (!mounted) return;
      setState(() {
        _doctors = list;
        _selected = list.isEmpty ? null : (_selected ?? list.first);
        _status = '${list.length} doctors loaded';
      });
    } catch (error) {
      if (mounted) setState(() => _status = 'Backend unavailable: $error');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Uri _voiceUri(String path) {
    return Uri.parse('$_base$path').replace(queryParameters: {'phone': _normalizedPhone()});
  }

  void _subscribeEvents() {
    _eventSubscription?.cancel();
    if (mounted) setState(() => _syncStatus = 'connecting');
    _eventSubscription = backendEventStream(_base).listen(
      _handleBackendEvent,
      onError: (error) {
        if (mounted) {
          setState(() {
            _syncStatus = 'offline';
            _syncMessage = error.toString();
          });
        }
      },
    );
  }

  void _handleBackendEvent(Map<String, dynamic> event) {
    if (!mounted) return;
    final type = event['type']?.toString() ?? '';
    final rawPayload = event['payload'];
    final payload = rawPayload is Map ? Map<String, dynamic>.from(rawPayload) : <String, dynamic>{};
    if (type == 'sync_error') {
      setState(() => _syncStatus = 'offline');
      return;
    }
    if (type == 'voice_request') {
      setState(() {
        _syncStatus = 'live';
        _syncMessage = 'Voice request shared with website';
      });
      return;
    }
    final labels = <String, Map<String, String>>{
      'en': {
        'appointment_booked': 'Website booked an appointment',
        'appointment_confirmed': 'Website confirmed an appointment',
        'appointment_cancelled': 'Website cancelled an appointment',
        'appointment_cleared': 'Doctor cleared an appointment',
        'report_created': 'Doctor added a report',
        'report_updated': 'Doctor updated a report',
      },
      'hi': {
        'appointment_booked': 'वेबसाइट ने अपॉइंटमेंट बुक किया',
        'appointment_confirmed': 'वेबसाइट ने अपॉइंटमेंट कन्फर्म किया',
        'appointment_cancelled': 'वेबसाइट ने अपॉइंटमेंट रद्द किया',
        'appointment_cleared': 'डॉक्टर ने अपॉइंटमेंट हटाया',
        'report_created': 'डॉक्टर ने रिपोर्ट जोड़ी',
        'report_updated': 'डॉक्टर ने रिपोर्ट अपडेट की',
      },
      'kn': {
        'appointment_booked': 'ವೆಬ್\u200Cಸೈಟ್ ಅಪಾಯಿಂಟ್ಮೆಂಟ್ ಬುಕ್ ಮಾಡಿದೆ',
        'appointment_confirmed': 'ವೆಬ್\u200Cಸೈಟ್ ಅಪಾಯಿಂಟ್ಮೆಂಟ್ ದೃಢಪಡಿಸಿದೆ',
        'appointment_cancelled': 'ವೆಬ್\u200Cಸೈಟ್ ಅಪಾಯಿಂಟ್ಮೆಂಟ್ ರದ್ದುಗೊಳಿಸಿದೆ',
        'appointment_cleared': 'ವೈದ್ಯರು ಅಪಾಯಿಂಟ್ಮೆಂಟ್ ತೆಗೆದುಹಾಕಿದರು',
        'report_created': 'ವೈದ್ಯರು ವರದಿ ಸೇರಿಸಿದರು',
        'report_updated': 'ವೈದ್ಯರು ವರದಿ ನವೀಕರಿಸಿದರು',
      },
    };
    final label = labels[_language]?[type];
    if (label == null) return;
    if (type.startsWith('appointment_') && payload['source'] == 'phone') return;
    final detail = payload['title']?.toString() ?? payload['appointmentId']?.toString() ?? '';
    final message = detail.isEmpty ? label : '$label: $detail';
    setState(() {
      _syncStatus = 'live';
      _syncMessage = message;
      _chat.add(_ChatLine(false, message));
    });
    if (type.startsWith('appointment_')) {
      _loadAppointments();
    }
    speak(label, _language);
  }

  Future<void> _loadAppointments() async {
    if (_normalizedPhone().isEmpty) {
      if (mounted) setState(() => _appointments = []);
      return;
    }
    try {
      final decoded = jsonDecode(await getJson(_voiceUri('/api/voice/appointments').toString())) as Map<String, dynamic>;
      final list = (decoded['appointments'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
      if (mounted) setState(() => _appointments = list);
    } catch (_) {
      if (mounted) setState(() => _appointments = []);
    }
  }

  Future<void> _bookSlot() async {
    final doctor = _selected;
    final date = _reply?['date']?.toString() ?? '';
    final slots = (_reply?['slots'] as List<dynamic>? ?? []).cast<String>();
    if (doctor == null || date.isEmpty || slots.isEmpty || _bookingBusy) return;
    final chosenSlot = _selectedSlot.isNotEmpty && slots.contains(_selectedSlot)
        ? _selectedSlot
        : pickRequestedSlot(_lastRequest, slots) ?? slots.first;
    if (!_requirePhone()) return;
    setState(() => _bookingBusy = true);
    try {
      final decoded = jsonDecode(await postJson('$_base/api/voice/bookings', {
        'doctorId': doctor.id,
        'phone': _normalizedPhone(),
        'date': date,
        'time': chosenSlot,
        'language': _language,
      })) as Map<String, dynamic>;
      final speech = decoded['speech']?.toString() ?? 'Appointment confirmed.';
      if (!mounted) return;
      setState(() {
        _chat.add(_ChatLine(false, speech));
        _status = 'booked';
      });
      await speak(speech, _language);
      await _loadAppointments();
    } catch (error) {
      if (mounted) setState(() => _status = 'Booking error: $error');
    } finally {
      if (mounted) setState(() => _bookingBusy = false);
    }
  }

  Future<void> _cancelAppointment(String id) async {
    try {
      await postJson(_voiceUri('/api/voice/appointments/$id/cancel').toString(), {});
      await _loadAppointments();
      if (mounted) setState(() => _status = 'appointment cancelled');
    } catch (error) {
      if (mounted) setState(() => _status = 'Cancel error: $error');
    }
  }

  Future<void> _sos() async {
    final doctor = _selected;
    await dialNumber('112');
    if (doctor != null) {
      await sendSms(doctor.phone, 'MediBook emergency from ${_normalizedPhone()}: please call me.');
    }
    await speak('Calling emergency help now.', _language);
  }

  void _handleSpeechEvent(Map<String, dynamic> event) {
    if (!mounted) return;
    final type = event['type']?.toString() ?? '';
    final text = event['text']?.toString() ?? '';
    if (type == 'partial') {
      setState(() => _partialText = text);
      return;
    }
    if (type == 'final' && text.isNotEmpty) {
      setState(() {
        _partialText = '';
        _listening = false;
      });
      _ask(text, fromSpeech: true);
      return;
    }
    if (type == 'error') {
      setState(() {
        _listening = false;
        _partialText = '';
        _status = 'Mic error: $text';
      });
      if (_liveMode) {
        Future.delayed(const Duration(seconds: 1), () {
          if (_liveMode && mounted) _startListening();
        });
      }
    }
  }

  Future<void> _startListening() async {
    final ok = await startSpeech(_language);
    if (!mounted) return;
    setState(() {
      _listening = ok;
      if (ok) _status = _t['listening']!;
    });
  }

  Future<void> _toggleLive() async {
    if (_liveMode) {
      setState(() {
        _liveMode = false;
        _listening = false;
        _partialText = '';
      });
      await stopSpeech();
      return;
    }
    setState(() => _liveMode = true);
    await _startListening();
  }

  Future<void> _ask(String pressed, {bool fromSpeech = false}) async {
    final doctor = _selected;
    if (doctor == null || _busy) return;
    final utterance = (pressed.trim().isEmpty ? _inputController.text : pressed).trim();
    if (utterance.isEmpty) return;

    setState(() {
      _busy = true;
      if (fromSpeech) _listening = false;
      _chat.add(_ChatLine(true, utterance));
      _inputController.clear();
      _status = 'AI is checking the calendar...';
    });

    try {
      final raw = await postJson('$_base/api/voice/agent', {
        'doctorId': doctor.id,
        'language': _language,
        'transcript': utterance,
        'phone': _normalizedPhone(),
      });
      final reply = jsonDecode(raw) as Map<String, dynamic>;
      final available = (reply['slots'] as List<dynamic>? ?? []).cast<String>();
      final picked = pickRequestedSlot(utterance, available);
      if (!mounted) return;
      setState(() {
        _reply = reply;
        _lastRequest = utterance;
        _selectedSlot = picked ?? (available.isEmpty ? '' : available.first);
        _chat.add(_ChatLine(false, reply['speech']?.toString() ?? ''));
        _status = reply['intent']?.toString() ?? 'done';
      });
      await speak(reply['speech']?.toString() ?? '', reply['language']?.toString() ?? _language);
    } catch (error) {
      if (mounted) setState(() => _status = 'AI error: $error');
    } finally {
      if (mounted) setState(() => _busy = false);
      if (fromSpeech && _liveMode && mounted) {
        await Future.delayed(const Duration(milliseconds: 400));
        if (_liveMode && mounted) await _startListening();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_showLogin) return _loginPage();
    return Scaffold(
      backgroundColor: black,
      appBar: AppBar(
        backgroundColor: black,
        foregroundColor: Colors.white,
        elevation: 0,
        title: Row(
          children: const [
            Icon(Icons.local_hospital, color: orange),
            SizedBox(width: 10),
            Text('MediBook', style: TextStyle(fontWeight: FontWeight.w800)),
            Text('Voice', style: TextStyle(color: orange, fontWeight: FontWeight.w800)),
          ],
        ),
        actions: [
          if (_sessionCookie.isNotEmpty)
            IconButton(
              icon: const Icon(Icons.logout, color: orange),
              onPressed: _logout,
              tooltip: _t['logout'],
            ),
          IconButton(
            icon: const Icon(Icons.refresh, color: orange),
            onPressed: () {
              if (_tab == 0) _loadDoctors();
              if (_tab == 1) _loadAppointments();
              if (_tab == 2) _loadReports();
            },
            tooltip: 'Refresh',
          ),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(56),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
            child: _fieldCard(_t['backend']!, _baseController, () {
              _subscribeEvents();
              _loadDoctors();
              if (_sessionCookie.isNotEmpty) _loadReports();
            }, onChanged: (_) => _subscribeEvents()),
          ),
        ),
      ),
      body: IndexedStack(
        index: _tab,
        children: [
          _voicePage(),
          _appointmentsPage(),
          _reportsPage(),
        ],
      ),
      bottomNavigationBar: BottomNavigationBar(
        backgroundColor: const Color(0xFF141414),
        selectedItemColor: orange,
        unselectedItemColor: Colors.white70,
        currentIndex: _tab,
        onTap: (index) {
          setState(() => _tab = index);
          if (index == 1) _loadAppointments();
          if (index == 2) _loadReports();
        },
        items: [
          BottomNavigationBarItem(icon: const Icon(Icons.mic), label: _t['ai']),
          BottomNavigationBarItem(icon: const Icon(Icons.event_note), label: _t['appointments']),
          BottomNavigationBarItem(icon: const Icon(Icons.description), label: _t['reports']),
        ],
      ),
    );
  }

  Widget _voicePage() {
    final doctor = _selected;
    final slots = (_reply?['slots'] as List<dynamic>? ?? []).cast<String>();
    final activeSlot = _selectedSlot.isNotEmpty && slots.contains(_selectedSlot) ? _selectedSlot : (slots.isEmpty ? '' : slots.first);
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
              _languageSwitch(),
              const SizedBox(height: 14),
              Text(_t['doctors']!, style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
              const SizedBox(height: 10),
              SizedBox(
                height: 118,
                child: _doctors.isEmpty
                    ? const Center(child: Text('No doctors loaded', style: TextStyle(color: Colors.white70)))
                    : ListView.separated(
                        scrollDirection: Axis.horizontal,
                        itemCount: _doctors.length,
                        separatorBuilder: (_, _) => const SizedBox(width: 10),
                        itemBuilder: (context, index) => _doctorCard(_doctors[index]),
                      ),
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: ElevatedButton.icon(
                      onPressed: doctor == null ? null : () => dialNumber(doctor.phone),
                      icon: const Icon(Icons.call),
                      label: Text(_t['call']!),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: orange,
                        foregroundColor: black,
                        minimumSize: const Size(0, 48),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: doctor == null
                          ? null
                          : () => sendSms(doctor.phone, _reply?['sms']?.toString() ?? 'MediBook appointment request'),
                      icon: const Icon(Icons.sms),
                      label: Text(_t['sms']!),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: orange,
                        side: const BorderSide(color: orange),
                        minimumSize: const Size(0, 48),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: _sos,
                      icon: const Icon(Icons.warning),
                      label: Text(_t['sos']!),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        side: const BorderSide(color: Colors.redAccent),
                        minimumSize: const Size(0, 48),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 18),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: const Color(0xFF141414),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: orange),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.mic, color: orange),
                        const SizedBox(width: 8),
                        Text(_t['ai']!, style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                      ],
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton.icon(
                        onPressed: _toggleLive,
                        icon: Icon(_listening ? Icons.mic_off : Icons.mic),
                        label: Text(_listening ? _t['liveStop']! : _t['liveStart']!),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: _listening ? Colors.white : orange,
                          foregroundColor: black,
                          minimumSize: const Size(0, 48),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                      ),
                    ),
                    if (_partialText.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 10),
                        child: Row(
                          children: [
                            const Icon(Icons.graphic_eq, color: orange, size: 18),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Text(
                                _partialText,
                                style: const TextStyle(color: orange, fontStyle: FontStyle.italic),
                              ),
                            ),
                          ],
                        ),
                      ),
                    const SizedBox(height: 12),
                    Wrap(
                      spacing: 8,
                      children: (quickPrompts[_language] ?? quickPrompts['en']!)
                          .map((prompt) => ActionChip(
                                label: Text(prompt),
                                backgroundColor: const Color(0xFF242424),
                                side: const BorderSide(color: orange),
                                labelStyle: const TextStyle(color: Colors.white),
                                onPressed: () => _ask(prompt),
                              ))
                          .toList(),
                    ),
                    const SizedBox(height: 12),
                    _fieldCard(_t['phone']!, _phoneController, null,
                        keyboard: TextInputType.phone,
                        focusNode: _phoneFocus,
                        hint: '9876543210',
                        onChanged: (_) => _loadAppointments()),
                    const SizedBox(height: 12),
                    SizedBox(
                      height: 220,
                      child: _chat.isEmpty
                          ? Center(
                              child: Text(
                                _t['hint']!,
                                style: const TextStyle(color: Colors.white54),
                                textAlign: TextAlign.center,
                              ),
                            )
                          : ListView.builder(
                              itemCount: _chat.length,
                              itemBuilder: (context, index) {
                                final item = _chat[index];
                                return Align(
                                  alignment: item.mine ? Alignment.centerRight : Alignment.centerLeft,
                                  child: Container(
                                    margin: const EdgeInsets.only(bottom: 8),
                                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                                    constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
                                    decoration: BoxDecoration(
                                      color: item.mine ? orange : Colors.white,
                                      borderRadius: BorderRadius.circular(14),
                                    ),
                                    child: Text(
                                      item.text,
                                      style: TextStyle(color: item.mine ? black : black, fontSize: 14),
                                    ),
                                  ),
                                );
                              },
                            ),
                    ),
                    if (slots.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 10),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              '${_t['next']!}: ${_reply?['date'] ?? ''}',
                              style: const TextStyle(color: orange, fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 8,
                              runSpacing: 6,
                              children: slots.take(8).map((slot) => ChoiceChip(
                                label: Text(slot),
                                selected: activeSlot == slot,
                                selectedColor: orange,
                                backgroundColor: const Color(0xFF242424),
                                side: const BorderSide(color: orange),
                                labelStyle: TextStyle(color: activeSlot == slot ? black : Colors.white),
                                onSelected: (_) => setState(() => _selectedSlot = slot),
                              )).toList(),
                            ),
                            const SizedBox(height: 10),
                            ElevatedButton.icon(
                              onPressed: _bookingBusy ? null : _bookSlot,
                              icon: _bookingBusy
                                  ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(color: black, strokeWidth: 2))
                                  : const Icon(Icons.event_available),
                              label: Text(_bookingBusy
                                  ? _t['booking']!
                                  : '${_t['bookSlot']!}${activeSlot.isEmpty ? '' : ' · $activeSlot'}'),
                              style: ElevatedButton.styleFrom(
                                backgroundColor: orange,
                                foregroundColor: black,
                                minimumSize: const Size(0, 44),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                              ),
                            ),
                          ],
                        ),
                      ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _inputController,
                            style: const TextStyle(color: Colors.white),
                            decoration: InputDecoration(
                              hintText: _t['hint'],
                              hintStyle: const TextStyle(color: Colors.white54),
                              filled: true,
                              fillColor: const Color(0xFF242424),
                              border: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(12),
                                borderSide: const BorderSide(color: orange),
                              ),
                            ),
                            onSubmitted: (_) => _ask(''),
                          ),
                        ),
                        const SizedBox(width: 8),
                        _busy
                            ? const SizedBox(width: 48, height: 48, child: CircularProgressIndicator(color: orange))
                            : IconButton.filled(
                                onPressed: () => _ask(''),
                                icon: const Icon(Icons.send),
                                color: black,
                                style: IconButton.styleFrom(backgroundColor: orange, minimumSize: const Size(48, 48)),
                                tooltip: _t['send'],
                              ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: const Color(0xFF141414),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: orange),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.event_note, color: orange),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(_t['myAppts']!, style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                        ),
                        IconButton(
                          icon: const Icon(Icons.refresh, color: orange),
                          onPressed: _loadAppointments,
                          tooltip: _t['refresh'],
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    if (_appointments.isEmpty)
                      Text(_t['noAppts']!, style: const TextStyle(color: Colors.white54))
                    else
                      ..._appointments.map(
                        (item) => Container(
                          margin: const EdgeInsets.only(bottom: 8),
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: const Color(0xFF242424),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      '${item['doctor_name'] ?? ''} · ${item['date'] ?? ''} ${item['time'] ?? ''}',
                                      style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      '${item['status'] ?? ''} · ${item['service_name'] ?? ''}',
                                      style: const TextStyle(color: orange, fontSize: 12),
                                    ),
                                  ],
                                ),
                              ),
                              if ((item['status']?.toString() ?? '') != 'cancelled')
                                TextButton(
                                  onPressed: () => _cancelAppointment(item['id'].toString()),
                                  child: Text(_t['cancel']!, style: const TextStyle(color: Colors.redAccent)),
                                ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Text(
                '${_t['status']!}: $_status',
                style: const TextStyle(color: Colors.white70, fontSize: 12),
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: _syncStatus == 'live'
                          ? Colors.greenAccent
                          : _syncStatus == 'offline'
                              ? Colors.redAccent
                              : orange,
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '${_t['sync']!}: $_syncStatus · $_syncMessage',
                      style: const TextStyle(color: Colors.white70, fontSize: 12),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      );
  }

  Widget _loginPage() {
    return Scaffold(
      backgroundColor: black,
      appBar: AppBar(
        backgroundColor: black,
        foregroundColor: Colors.white,
        elevation: 0,
        title: Row(
          children: const [
            Icon(Icons.local_hospital, color: orange),
            SizedBox(width: 10),
            Text('MediBook', style: TextStyle(fontWeight: FontWeight.w800)),
            Text(' Login', style: TextStyle(color: orange, fontWeight: FontWeight.w800)),
          ],
        ),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(56),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
            child: _fieldCard(_t['backend']!, _baseController, null, onChanged: (_) => _subscribeEvents()),
          ),
        ),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _languageSwitch(),
              const SizedBox(height: 18),
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: const Color(0xFF141414),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: orange),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.login, color: orange),
                        const SizedBox(width: 8),
                        Text(_t['login']!, style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                      ],
                    ),
                    const SizedBox(height: 14),
                    _fieldCard(_t['email']!, _emailController, null, keyboard: TextInputType.emailAddress),
                    const SizedBox(height: 12),
                    _fieldCard(_t['password']!, _passwordController, null),
                    const SizedBox(height: 14),
                    if (_loginError.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Text(_loginError, style: const TextStyle(color: Colors.redAccent, fontSize: 12)),
                      ),
                    ElevatedButton.icon(
                      onPressed: _loginBusy ? null : _login,
                      icon: _loginBusy
                          ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(color: black, strokeWidth: 2))
                          : const Icon(Icons.login),
                      label: Text(_loginBusy ? '...' : _t['loginBtn']!),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: orange,
                        foregroundColor: black,
                        minimumSize: const Size(0, 48),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                    ),
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: () => setState(() => _showLogin = false),
                      icon: const Icon(Icons.person_off),
                      label: Text(_t['guest']!),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: orange,
                        side: const BorderSide(color: orange),
                        minimumSize: const Size(0, 48),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _appointmentsPage() {
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _fieldCard(_t['phone']!, _phoneController, _loadAppointments,
                keyboard: TextInputType.phone, focusNode: _phoneFocus, hint: '9876543210'),
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: const Color(0xFF141414),
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: orange),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.event_note, color: orange),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(_t['appointments']!,
                            style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                      ),
                      IconButton(
                        icon: const Icon(Icons.refresh, color: orange),
                        onPressed: _loadAppointments,
                        tooltip: _t['refresh'],
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  if (_appointments.isEmpty)
                    Text(_t['noAppts']!, style: const TextStyle(color: Colors.white54))
                  else
                    ..._appointments.map(
                      (item) => Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: const Color(0xFF242424),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '${item['doctor_name'] ?? ''} · ${item['date'] ?? ''} ${item['time'] ?? ''}',
                                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    '${item['status'] ?? ''} · ${item['service_name'] ?? ''}',
                                    style: const TextStyle(color: orange, fontSize: 12),
                                  ),
                                ],
                              ),
                            ),
                            if ((item['status']?.toString() ?? '') != 'cancelled')
                              TextButton(
                                onPressed: () => _cancelAppointment(item['id'].toString()),
                                child: Text(_t['cancel']!, style: const TextStyle(color: Colors.redAccent)),
                              ),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _reportsPage() {
    if (_sessionCookie.isEmpty) {
      return SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.lock, color: orange, size: 48),
                const SizedBox(height: 12),
                Text(_t['needLogin']!, textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.white, fontSize: 16)),
                const SizedBox(height: 16),
                ElevatedButton.icon(
                  onPressed: () => setState(() => _showLogin = true),
                  icon: const Icon(Icons.login),
                  label: Text(_t['loginBtn']!),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: orange,
                    foregroundColor: black,
                    minimumSize: const Size(0, 48),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }
    final summary = <String, int>{
      'total': _reportSummary['total'] ?? 0,
      'pending': _reportSummary['pending'] ?? 0,
      'urgent': _reportSummary['urgent'] ?? 0,
    };
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('${_t['signedIn']!}: $_doctorName',
                style: const TextStyle(color: orange, fontWeight: FontWeight.bold)),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              children: summary.entries
                  .map((item) => Chip(
                        label: Text('${item.key}: ${item.value}'),
                        backgroundColor: const Color(0xFF242424),
                        side: const BorderSide(color: orange),
                        labelStyle: const TextStyle(color: Colors.white),
                      ))
                  .toList(),
            ),
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: const Color(0xFF141414),
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: orange),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.description, color: orange),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(_t['reports']!,
                            style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                      ),
                      _reportsLoading
                          ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(color: orange, strokeWidth: 2))
                          : IconButton(
                              icon: const Icon(Icons.refresh, color: orange),
                              onPressed: _loadReports,
                              tooltip: _t['refresh'],
                            ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  if (_reports.isEmpty)
                    Text(_t['noReports']!, style: const TextStyle(color: Colors.white54))
                  else
                    ..._reports.map(
                      (item) => Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: const Color(0xFF242424),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${item['patient_name'] ?? ''} · ${item['title'] ?? ''}',
                              style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${item['type'] ?? ''} · ${item['status'] ?? ''} · ${item['priority'] ?? ''}',
                              style: const TextStyle(color: orange, fontSize: 12),
                            ),
                            if ((item['due_date']?.toString() ?? '').isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 4),
                                child: Text('Due ${item['due_date']}',
                                    style: const TextStyle(color: Colors.white70, fontSize: 12)),
                              ),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _languageSwitch() {
    return Row(
      children: [
        for (final entry in [['en', 'English'], ['hi', 'हिन्दी'], ['kn', 'ಕನ್ನಡ']])
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(right: 8),
              child: ChoiceChip(
                label: Center(child: Text(entry[1])),
                selected: _language == entry[0],
                selectedColor: orange,
                backgroundColor: const Color(0xFF202020),
                side: const BorderSide(color: orange),
                labelStyle: TextStyle(color: _language == entry[0] ? black : Colors.white),
                onSelected: (_) {
                  setState(() => _language = entry[0]);
                  if (_liveMode) _startListening();
                },
              ),
            ),
          ),
      ],
    );
  }

  Widget _doctorCard(_Doctor doctor) {
    final selected = _selected?.id == doctor.id;
    return SizedBox(
      width: 210,
      child: GestureDetector(
        onTap: () => setState(() {
          _selected = doctor;
          _reply = null;
        }),
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: selected ? orange : Colors.white, width: selected ? 3 : 1),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(doctor.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: black, fontWeight: FontWeight.bold)),
              const SizedBox(height: 4),
              Text(doctor.specialty, maxLines: 1, style: const TextStyle(color: orange, fontSize: 12, fontWeight: FontWeight.w700)),
              const SizedBox(height: 8),
              Row(
                children: [
                  const Icon(Icons.phone, size: 14, color: black),
                  const SizedBox(width: 4),
                  Expanded(child: Text(doctor.phone, style: const TextStyle(color: black, fontSize: 12))),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _fieldCard(String label, TextEditingController controller, VoidCallback? refresh, {TextInputType keyboard = TextInputType.text, ValueChanged<String>? onChanged, FocusNode? focusNode, String? hint}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: const Color(0xFF141414),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: orange),
      ),
      child: Row(
        children: [
          SizedBox(width: 90, child: Text(label, style: const TextStyle(color: orange, fontSize: 12))),
          const SizedBox(width: 8),
          Expanded(
            child: TextField(
              controller: controller,
              focusNode: focusNode,
              keyboardType: keyboard,
              style: const TextStyle(color: Colors.white),
              decoration: InputDecoration(border: InputBorder.none, hintText: hint, hintStyle: const TextStyle(color: Colors.white54)),
              onChanged: onChanged,
            ),
          ),
          if (refresh != null)
            IconButton(
              icon: const Icon(Icons.check, color: orange),
              onPressed: refresh,
              tooltip: 'Apply',
            ),
        ],
      ),
    );
  }
}
