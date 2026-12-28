import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:furfeel_mobile/main.dart';
import 'package:furfeel_mobile/screens/auth/login_page.dart';
import 'package:furfeel_mobile/screens/home/root_shell.dart';
// Both come with supabase_flutter.
// ignore: depend_on_referenced_packages
import 'package:http/http.dart' show Request, Response;
// ignore: depend_on_referenced_packages
import 'package:http/testing.dart' show MockClient;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// "Forgot password?" from start to finish (docs/04), on the real app root and
/// the real Supabase client. Only the server and the phone that hands the app
/// its links are fake.
void main() {
  testWidgets('a reset link asks for a new password, then opens home', (
    tester,
  ) async {
    const link = 'io.furfeel.app://login-callback';
    const user = {'id': 'owner-1', 'email': 'owner@example.com'};
    late MockStreamHandlerEventSink phone;
    String? savedPassword;

    Future<Response> server(Request request) async {
      final Object reply;
      switch (request.url.path) {
        case '/auth/v1/token':
          reply = {
            'access_token': 'token',
            'token_type': 'bearer',
            'expires_in': 3600,
            'refresh_token': 'refresh',
            'user': user,
          };
        case '/auth/v1/user':
          savedPassword = jsonDecode(request.body)['password'] as String?;
          reply = user;
        case '/rest/v1/users':
          reply = [
            {'role': 'owner'},
          ];
        default:
          reply = <Object>[];
      }
      return Response(
        jsonEncode(reply),
        200,
        headers: {'content-type': 'application/json'},
        request: request,
      );
    }

    // The test font is much wider than the app's, too wide for some buttons.
    tester.platformDispatcher.textScaleFactorTestValue = 0.8;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    SharedPreferences.setMockInitialValues({});
    tester.binding.defaultBinaryMessenger.setMockStreamHandler(
      const EventChannel('com.llfbandit.app_links/events'),
      MockStreamHandler.inline(
        onListen: (_, events) {
          phone = events;
        },
      ),
    );
    await Supabase.initialize(
      url: 'https://demo.supabase.co',
      publishableKey: 'anon',
      httpClient: MockClient(server),
      // Its timer would outlive the test.
      authOptions: const FlutterAuthClientOptions(autoRefreshToken: false),
    );
    await tester.pumpWidget(const FurFeelApp());
    await tester.pumpAndSettle(const Duration(milliseconds: 500));

    await tester.tap(find.text('I already have an account'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, 'owner@example.com');
    await tester.tap(find.text('Forgot password?'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Password reset link sent'), findsOne);
    await tester.pump(const Duration(seconds: 5)); // off to find the email
    await tester.pumpAndSettle();

    // A used or expired link says so, right where a new one can be asked for.
    phone.success(
      '$link?error=access_denied&error_code=otp_expired'
      '&error_description=Email+link+is+invalid+or+has+expired',
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('has expired or was already used'), findsOne);
    expect(find.text('Forgot password?'), findsOne);

    // A good link closes the sign-in page and asks for the new password.
    phone.success('$link?code=good');
    await tester.pumpAndSettle();
    expect(find.byType(LoginPage), findsNothing);
    expect(find.text('Choose a new password'), findsOne);

    await tester.enterText(find.byType(TextField), 'short');
    await tester.tap(find.text('Change password'));
    await tester.pumpAndSettle();
    expect(find.text('Password needs at least 8 characters.'), findsOne);
    expect(savedPassword, isNull);

    await tester.enterText(find.byType(TextField), 'long enough');
    await tester.tap(find.text('Change password'));
    await tester.pumpAndSettle();
    expect(savedPassword, 'long enough');
    expect(find.byType(RootShell), findsOne);
  });
}
