import 'package:flutter_test/flutter_test.dart';

import 'package:donelog/util/log_time.dart';

void main() {
  group('account timezone', () {
    test('an instant near UTC midnight lands on the account-local day', () {
      final instant = DateTime.utc(2026, 12, 25, 23, 30);
      expect(accountDate(instant, 'Africa/Cairo'), DateTime(2026, 12, 26));
      expect(accountDate(instant, 'UTC'), DateTime(2026, 12, 25));
      expect(accountDate(instant, 'America/New_York'), DateTime(2026, 12, 25));
    });

    test('account zone differs from the device zone by construction', () {
      final instant = DateTime.utc(2026, 12, 25, 22, 30);
      expect(accountWallClock(instant, 'Asia/Tokyo'), DateTime(2026, 12, 26, 7, 30));
      expect(accountWallClock(instant, 'America/Los_Angeles'), DateTime(2026, 12, 25, 14, 30));
      // An unknown or empty zone resolves to UTC, never the phone's zone.
      expect(accountDate(instant, ''), DateTime(2026, 12, 25));
      expect(accountDate(instant, 'Not/AZone'), DateTime(2026, 12, 25));
    });

    test('account-local today follows the zone at midnight', () {
      expect(
        accountToday('Africa/Cairo', nowUtc: DateTime.utc(2026, 12, 25, 22, 0)),
        DateTime(2026, 12, 26),
      );
      expect(
        accountToday('Asia/Tokyo', nowUtc: DateTime.utc(2026, 12, 25, 22, 0)),
        DateTime(2026, 12, 26),
      );
      expect(
        accountToday('UTC', nowUtc: DateTime.utc(2026, 12, 25, 22, 0)),
        DateTime(2026, 12, 25),
      );
    });

    test('next account midnight across a DST change', () {
      // America/New_York springs forward on 2027-03-14 at 02:00 local.
      final beforeDst = DateTime.utc(2027, 3, 13, 12, 0);
      expect(nextAccountMidnight(beforeDst, 'America/New_York'), DateTime.utc(2027, 3, 14, 5, 0));
      final onDstDay = DateTime.utc(2027, 3, 14, 12, 0);
      expect(nextAccountMidnight(onDstDay, 'America/New_York'), DateTime.utc(2027, 3, 15, 4, 0));
    });

    test('next account midnight in Cairo', () {
      final instant = DateTime.utc(2026, 12, 25, 10, 0);
      expect(nextAccountMidnight(instant, 'Africa/Cairo'), DateTime.utc(2026, 12, 25, 22, 0));
    });

    test('wall clock reflects DST offsets', () {
      final est = DateTime.utc(2027, 3, 14, 6, 30);
      final edt = DateTime.utc(2027, 3, 14, 7, 0);
      expect(accountWallClock(est, 'America/New_York'), DateTime(2027, 3, 14, 1, 30));
      expect(accountWallClock(edt, 'America/New_York'), DateTime(2027, 3, 14, 3, 0));
      expect(accountDate(est, 'America/New_York'), DateTime(2027, 3, 14));
    });
  });
}
