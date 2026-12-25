class User {
  const User({
    required this.id,
    required this.identifier,
    required this.name,
    required this.role,
    required this.mustChangePassword,
  });

  factory User.fromJson(Map<String, dynamic> json) => User(
    id: json['id'] as String,
    identifier: json['identifier'] as String,
    name: json['name'] as String,
    role: json['role'] as String,
    mustChangePassword: json['must_change_password'] as bool? ?? false,
  );

  final String id;
  final String identifier;
  final String name;
  final String role;
  final bool mustChangePassword;

  Map<String, dynamic> toJson() => {
    'id': id,
    'identifier': identifier,
    'name': name,
    'role': role,
    'must_change_password': mustChangePassword,
  };
}

/// What the device keeps between launches. Written as one entry so the refresh token and
/// the user it belongs to can never get out of step.
class StoredSession {
  const StoredSession({required this.refreshToken, required this.user});

  factory StoredSession.fromJson(Map<String, dynamic> json) => StoredSession(
    refreshToken: json['refresh_token'] as String,
    user: User.fromJson(json['user'] as Map<String, dynamic>),
  );

  final String refreshToken;
  final User user;

  Map<String, dynamic> toJson() => {'refresh_token': refreshToken, 'user': user.toJson()};
}
