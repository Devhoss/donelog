import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

import 'models.dart';

/// UI choices that should survive a restart but are not account data: the
/// sidebar Views pinned to the pills under the quick-add box, and which drawer
/// section the user last opened (Calendar starts closed).
class UiPrefs {
  UiPrefs({this.fileName = 'ui-prefs.json'});

  final String fileName;
  final Set<SavedView> pinnedViews = {};

  /// `calendar`, `views` or `tags`; null when every section is collapsed.
  String? openPane;

  /// The Calendar's last view (`agenda`, `day`, `week` or `month`).
  String? calendarView;

  /// Calendar layers the user switched off: `schedule`, `history`, `forecast`.
  final Set<String> calendarLayersOff = {};
  Future<void>? _loaded;

  /// Reads once; a missing or unreadable file simply leaves the defaults.
  Future<void> load() => _loaded ??= _read();

  Future<void> _read() async {
    try {
      final file = await _file();
      if (!await file.exists()) return;
      final json = jsonDecode(await file.readAsString());
      if (json is! Map) return;
      final pane = json['open_pane'];
      if (pane is String && const {'calendar', 'views', 'tags'}.contains(pane)) {
        openPane = pane;
      }
      final view = json['calendar_view'];
      if (view is String && const {'agenda', 'day', 'week', 'month'}.contains(view)) {
        calendarView = view;
      }
      final layers = json['calendar_layers_off'];
      if (layers is List) {
        calendarLayersOff.addAll([
          for (final layer in layers)
            if (layer is String && const {'schedule', 'history', 'forecast'}.contains(layer)) layer,
        ]);
      }
      final raw = json['pinned_views'];
      if (raw is! List) return;
      pinnedViews
        ..clear()
        ..addAll([
          for (final key in raw)
            if (key is String)
              ...SavedView.values.where((view) => view.key == key),
        ]);
    } catch (_) {
      // A private or read-only storage area just forgets the pins.
    }
  }

  Future<void> save() async {
    try {
      final file = await _file();
      await file.parent.create(recursive: true);
      await file.writeAsString(jsonEncode({
        'pinned_views': [for (final view in pinnedViews) view.key],
        'open_pane': openPane,
        'calendar_view': calendarView,
        'calendar_layers_off': [for (final layer in calendarLayersOff) layer],
      }));
    } catch (_) {
      // Same: a failed write must never break the UI.
    }
  }

  Future<File> _file() async {
    final dir = await getApplicationSupportDirectory();
    return File('${dir.path}${Platform.pathSeparator}$fileName');
  }
}
