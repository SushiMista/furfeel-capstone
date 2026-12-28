import 'package:flutter/material.dart';

import 'package:furfeel_mobile/data/furfeel_repository.dart';
import 'package:furfeel_mobile/theme/furfeel_tokens.dart';
import 'package:furfeel_mobile/util/errors.dart';
import 'package:furfeel_mobile/widgets/auth_form.dart';
import 'package:furfeel_mobile/widgets/auth_pattern_background.dart';

/// Where the emailed reset link ends up (docs/04). The link has already signed
/// the person in, so all that is left is choosing the password.
class NewPasswordPage extends StatefulWidget {
  const NewPasswordPage({
    super.key,
    required this.repository,
    required this.email,
    required this.onDone,
  });

  final FurFeelRepository repository;

  /// Shown on the page: the link may be for another account than the one that
  /// was signed in on this phone.
  final String? email;

  /// Called once the password is saved, or when the person cancels.
  final VoidCallback onDone;

  @override
  State<NewPasswordPage> createState() => _NewPasswordPageState();
}

class _NewPasswordPageState extends State<NewPasswordPage> {
  final _password = TextEditingController();
  String? _error;
  bool _saving = false;
  bool _obscure = true;

  @override
  void dispose() {
    _password.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_password.text.length < 8) {
      setState(() => _error = 'Password needs at least 8 characters.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.repository.changePassword(_password.text);
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Password changed')));
      widget.onDone();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e is FurFeelDataException
            ? e.message
            : actionErrorMessage(e, 'That change');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Scaffold(
      body: AuthPatternBackground(
        color: context.ff.brand,
        child: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: ListView(
                padding: const EdgeInsets.symmetric(
                  horizontal: FurFeelTokens.space5,
                  vertical: FurFeelTokens.space7,
                ),
                children: [
                  Text(
                    'Choose a new password',
                    style: textTheme.headlineSmall?.copyWith(
                      color: context.ff.brandInk,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: FurFeelTokens.space2),
                  Text(
                    'This is for ${widget.email}.',
                    style: textTheme.bodyMedium?.copyWith(
                      color: context.ff.inkMuted,
                    ),
                  ),
                  const SizedBox(height: FurFeelTokens.space5),
                  TextField(
                    controller: _password,
                    autofocus: true,
                    obscureText: _obscure,
                    autofillHints: const [AutofillHints.newPassword],
                    onSubmitted: (_) => _save(),
                    decoration: InputDecoration(
                      labelText: 'New password',
                      helperText: 'At least 8 characters',
                      prefixIcon: const Icon(Icons.lock_outline),
                      suffixIcon: IconButton(
                        onPressed: () => setState(() => _obscure = !_obscure),
                        tooltip: _obscure ? 'Show password' : 'Hide password',
                        icon: Icon(
                          _obscure
                              ? Icons.visibility_outlined
                              : Icons.visibility_off_outlined,
                          color: context.ff.inkMuted,
                        ),
                      ),
                    ),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: FurFeelTokens.space4),
                    InlineFormError(message: _error!),
                  ],
                  const SizedBox(height: FurFeelTokens.space5),
                  ElevatedButton(
                    onPressed: _saving ? null : _save,
                    child: _saving
                        ? const BusyButtonLabel(label: 'Saving')
                        : const Text('Change password'),
                  ),
                  const SizedBox(height: FurFeelTokens.space2),
                  TextButton(
                    onPressed: _saving ? null : widget.onDone,
                    child: const Text('Cancel'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
