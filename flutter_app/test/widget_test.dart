import 'package:flutter_test/flutter_test.dart';

import 'package:medibook_voice/main.dart';

void main() {
  testWidgets('MediBook login and guest navigation render', (WidgetTester tester) async {
    await tester.pumpWidget(const MediBookApp());
    expect(find.text('MediBook'), findsOneWidget);
    expect(find.text('Doctor login'), findsOneWidget);
    expect(find.text('Sign in'), findsOneWidget);

    await tester.tap(find.text('Continue as guest'));
    await tester.pump();
    expect(find.text('Voice'), findsOneWidget);
    expect(find.text('Appointments'), findsOneWidget);
    expect(find.text('Reports'), findsOneWidget);
  });

  test('slot picker understands time requests', () {
    const slots = ['09:00', '10:30', '14:00', '15:30'];
    expect(pickRequestedSlot('book at 10:30', slots), '10:30');
    expect(pickRequestedSlot('book between 10 and 12', slots), '10:30');
    expect(pickRequestedSlot('book between 2 and 4', slots), '14:00');
    expect(pickRequestedSlot('after 3 pm', slots), '15:30');
    expect(pickRequestedSlot('morning please', slots), '09:00');
  });
}
