import '../auth/api_client.dart';
import 'models.dart';

/// What the server said about one record of a batch.
enum RecordStatus { written, duplicate }

class WriteResult {
  const WriteResult({required this.statuses, required this.fileCreated});

  /// By transaction id. Both statuses mean the row is in the report file.
  final Map<String, RecordStatus> statuses;
  final bool fileCreated;
}

/// The `/inventory/*` endpoints (system prompt §11). Reads hand back the sheet body as the server
/// sent it; parsing is up to the caller.
class InventoryApi {
  InventoryApi(this._client, {this.writeTimeout = const Duration(seconds: 75)});

  final ApiClient _client;

  /// The first write of a period creates the folder and copies the templates: ~16 s seen in tests.
  final Duration writeTimeout;

  /// Largest batch the server accepts.
  static const maxBatch = 50;

  /// Diagnostics only. This endpoint cannot write to the inventory report.
  Future<void> reportQueue(Map<String, dynamic> body, {required String asUser}) async {
    final response = await _client.request(
      'POST',
      'inventory/queue-report',
      body: body,
      asUser: asUser,
      timeout: const Duration(seconds: 10),
    );
    if (response is! Map || response['received'] != true) {
      throw const ApiException(502, 'unexpected_answer', '');
    }
  }

  static final _plant = RegExp(r'^[0-9A-Z]{4}$');

  String _base(String plant, Period period) {
    if (!_plant.hasMatch(plant)) throw ArgumentError.value(plant, 'plant');
    return 'inventory/$plant/${period.code}';
  }

  Future<MasterData> master() async {
    try {
      final data = await _client.request('GET', 'inventory/master') as Map<String, dynamic>;
      return MasterData.fromJson(data);
    } on ApiException catch (e) {
      if (e.code != 'forbidden') rethrow;
      // Replace the user's cached scope after explicit revocation.
      return const MasterData(plants: [], statuses: [], canCount: false);
    }
  }

  /// Where the tag of the file's content travels inside a body returned by [data], so that
  /// the tag is always kept, and replaced, together with the cells it names.
  static const dataTagKey = 'etag';

  /// Sheet "DataKK". `created: true` with empty values when the server just made the file.
  ///
  /// [heldTag] is the tag (under [dataTagKey]) of the body the caller still holds: the
  /// answer is null when the file's content is still that one, and the server then has not
  /// opened the workbook. A body without a tag is one the server does not vouch for with a
  /// tag; the next call then goes without.
  ///
  /// [fresh] is the user asking for the file as it is now: the server then reads the file
  /// itself instead of answering from a copy, its own or the caller's.
  Future<Map<String, dynamic>?> data(String plant, Period period, {String? heldTag, bool fresh = false}) async {
    if (fresh) heldTag = null;
    var unchanged = false;
    String? tag;
    final body = await _client.request(
      'GET',
      '${_base(plant, period)}/data${fresh ? '?fresh=true' : ''}',
      timeout: writeTimeout,
      headers: heldTag == null ? const {} : {'If-None-Match': heldTag},
      onAnswer: (status, headers) {
        unchanged = status == 304;
        tag = headers['etag'];
      },
    );
    if (unchanged) {
      // Not an answer to a question that named no content.
      if (heldTag == null) throw const ApiException(304, 'http_304', 'Not modified, but nothing was held.');
      return null;
    }
    final sheet = body as Map<String, dynamic>;
    sheet.remove(dataTagKey);
    if (tag != null && tag!.isNotEmpty) sheet[dataTagKey] = tag;
    return sheet;
  }

  /// Sheet "Mẫu BBKK" from the header row down; empty values when the file does not exist yet.
  ///
  /// Always asked for in the 21-column layout (`layout=2`, CR 2026-12-15). A server from before
  /// that ignores the parameter and answers the 19-column one; the parser reads both and tells
  /// them apart by the header row.
  Future<Map<String, dynamic>> records(String plant, Period period) async =>
      await _client.request('GET', '${_base(plant, period)}/records?layout=2') as Map<String, dynamic>;

  /// Marks the row of [transactionId] as deleted in the report file ("X" in column "Đánh dấu
  /// xóa", with the time, [device] and the signed-in user). Returns when the mark is in the file,
  /// whether this call made it or it was there already; throws otherwise (`record_not_found`,
  /// `record_changed`, `forbidden`, …). [asUser] as in [write]: the server writes the signed-in
  /// user next to the mark.
  Future<void> markDeleted(
    String plant,
    Period period,
    String transactionId, {
    required String device,
    String? asUser,
  }) async {
    if (transactionId.isEmpty) throw ArgumentError.value(transactionId, 'transactionId');
    final data = await _client.request(
      'POST',
      '${_base(plant, period)}/records/${Uri.encodeComponent(transactionId)}/delete-mark',
      body: {'device': device},
      timeout: writeTimeout,
      asUser: asUser,
    );
    final status = data is Map<String, dynamic> ? data['status'] : null;
    if (status != 'marked' && status != 'already_marked') {
      throw const ApiException(502, 'unexpected_answer', '');
    }
  }

  /// [asUser] is the user who made [rows]: the server writes the signed-in user next to each
  /// row, so the batch is only sent while that user is the one signed in.
  Future<WriteResult> write(String plant, Period period, List<CountRow> rows, {String? asUser}) async {
    if (rows.isEmpty || rows.length > maxBatch) throw ArgumentError.value(rows.length, 'rows');
    final data =
        await _client.request(
              'POST',
              '${_base(plant, period)}/records',
              body: {
                'records': [for (final r in rows) r.toRecordJson()],
              },
              timeout: writeTimeout,
              asUser: asUser,
            )
            as Map<String, dynamic>;
    final statuses = <String, RecordStatus>{};
    for (final r in (data['results'] as List? ?? const [])) {
      final m = r as Map<String, dynamic>;
      final status = switch (m['status']) {
        'written' => RecordStatus.written,
        'duplicate' => RecordStatus.duplicate,
        _ => null,
      };
      if (status != null) statuses[m['transaction_id'] as String] = status;
    }
    return WriteResult(statuses: statuses, fileCreated: data['file_created'] == true);
  }
}
