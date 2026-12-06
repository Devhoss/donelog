import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/tokens.dart';

/// Pick the square that becomes the profile picture. The preview is drawn from
/// the same crop rect that gets encoded, so what you see is what uploads.
class AvatarCropScreen extends StatefulWidget {
  const AvatarCropScreen({super.key, required this.bytes});

  final Uint8List bytes;

  @override
  State<AvatarCropScreen> createState() => _AvatarCropScreenState();
}

class _AvatarCropScreenState extends State<AvatarCropScreen> {
  ui.Image? _image;
  double _zoom = 1;
  Offset _offset = Offset.zero;
  bool _saving = false;

  /// The encoded square's edge, before the server's own 256px pass.
  static const double _outputSide = 512;

  @override
  void initState() {
    super.initState();
    _decode();
  }

  Future<void> _decode() async {
    try {
      final codec = await ui.instantiateImageCodec(widget.bytes);
      final frame = await codec.getNextFrame();
      if (mounted) setState(() => _image = frame.image);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('That picture could not be opened.')),
        );
        Navigator.of(context).maybePop();
      }
    }
  }

  @override
  void dispose() {
    _image?.dispose();
    super.dispose();
  }

  /// How the image is scaled to cover the square viewport at zoom 1.
  double _baseScale(double side) {
    final img = _image!;
    return math.max(side / img.width, side / img.height);
  }

  /// The part of the source image inside the square, in image pixels.
  Rect _cropRect(double side) {
    final img = _image!;
    final scale = _baseScale(side) * _zoom;
    final visible = side / scale;
    final center = Offset(
      img.width / 2 - _offset.dx / scale,
      img.height / 2 - _offset.dy / scale,
    );
    final left = (center.dx - visible / 2).clamp(0.0, math.max(0.0, img.width - visible)).toDouble();
    final top = (center.dy - visible / 2).clamp(0.0, math.max(0.0, img.height - visible)).toDouble();
    return Rect.fromLTWH(left, top, visible, visible);
  }

  void _clampOffset(double side) {
    final img = _image!;
    final scale = _baseScale(side) * _zoom;
    final maxX = math.max(0.0, (img.width * scale - side) / 2);
    final maxY = math.max(0.0, (img.height * scale - side) / 2);
    _offset = Offset(
      _offset.dx.clamp(-maxX, maxX).toDouble(),
      _offset.dy.clamp(-maxY, maxY).toDouble(),
    );
  }

  Future<void> _save(double side) async {
    final img = _image;
    if (img == null || _saving) return;
    setState(() => _saving = true);
    try {
      final src = _cropRect(side);
      final recorder = ui.PictureRecorder();
      final canvas = Canvas(recorder);
      final paint = Paint()..filterQuality = FilterQuality.high;
      canvas.drawImageRect(
        img,
        src,
        Rect.fromLTWH(0, 0, _outputSide, _outputSide),
        paint,
      );
      final picture = recorder.endRecording();
      final out = await picture.toImage(_outputSide.toInt(), _outputSide.toInt());
      final data = await out.toByteData(format: ui.ImageByteFormat.png);
      picture.dispose();
      out.dispose();
      if (data == null) throw StateError('no bytes');
      if (mounted) Navigator.of(context).pop<Uint8List>(data.buffer.asUint8List());
    } catch (_) {
      if (mounted) {
        setState(() => _saving = false);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not prepare that picture.')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final side = math.min(MediaQuery.sizeOf(context).width - 48, 340.0);
    final image = _image;
    return Scaffold(
      backgroundColor: t.bg,
      appBar: AppBar(
        backgroundColor: t.bg,
        foregroundColor: t.text,
        elevation: 0,
        title: Text('Crop photo', style: logText(size: 17, weight: 600, color: t.text)),
        leading: TextButton(
          onPressed: _saving ? null : () => Navigator.of(context).pop(),
          child: Text('Cancel', style: logText(size: 14, color: t.dim)),
        ),
        leadingWidth: 76,
        actions: [
          TextButton(
            onPressed: image == null || _saving ? null : () => _save(side),
            child: Text(
              _saving ? 'Saving…' : 'Use photo',
              style: logText(size: 14, weight: 600, color: t.accent),
            ),
          ),
        ],
      ),
      body: image == null
          ? Center(child: CircularProgressIndicator(color: t.accent))
          : Column(
              children: [
                const Spacer(),
                GestureDetector(
                  onScaleUpdate: (details) {
                    setState(() {
                      if (details.scale != 1) {
                        _zoom = (_zoom * details.scale).clamp(1.0, 4.0);
                      }
                      _offset += details.focalPointDelta;
                      _clampOffset(side);
                    });
                  },
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(LogRadius.l),
                    child: SizedBox(
                      width: side,
                      height: side,
                      child: CustomPaint(
                        painter: _CropPainter(
                          image: image,
                          crop: _cropRect(side),
                          border: t.line2,
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                Text('Pinch to zoom · drag to move',
                    style: logText(size: 12, mono: true, color: t.faint)),
                const Spacer(flex: 2),
              ],
            ),
    );
  }
}

class _CropPainter extends CustomPainter {
  _CropPainter({required this.image, required this.crop, required this.border});

  final ui.Image image;
  final Rect crop;
  final Color border;

  @override
  void paint(Canvas canvas, Size size) {
    final dst = Offset.zero & size;
    canvas.drawImageRect(
      image,
      crop,
      dst,
      Paint()..filterQuality = FilterQuality.medium,
    );
    canvas.drawRect(
      dst,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = border,
    );
  }

  @override
  bool shouldRepaint(_CropPainter old) => old.crop != crop || old.image != image;
}
