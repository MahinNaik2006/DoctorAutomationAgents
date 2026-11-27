import 'package:flutter_test/flutter_test.dart';

import 'package:medibook_voice/main.dart';

void main() {
  testWidgets('MediBook Voice renders', (WidgetTester tester) async {
    await tester.pumpWidget(const MediBookApp());
    expect(find.text('MediBook'), findsOneWidget);
    expect(find.text('Voice'), findsOneWidget);
  });
}
