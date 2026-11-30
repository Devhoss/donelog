package store

import "database/sql"

func (s *Store) StopSeries(userID, id int64) (Task, error) {
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return Task{}, err
	}
	defer tx.Rollback()
	cur, err := getTaskTx(tx, userID, id)
	if err != nil {
		return Task{}, err
	}
	rootID := cur.ID
	if cur.InstanceOfID != nil {
		rootID = *cur.InstanceOfID
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return Task{}, err
	}
	if _, err := tx.Exec(`UPDATE tasks SET series_stopped_at=?,seq=?,updated_at=? WHERE id=? AND user_id=?`, nowStr, seq, nowStr, id, userID); err != nil {
		return Task{}, err
	}
	if rootID != id {
		seq2, err := nextSeq(tx)
		if err != nil {
			return Task{}, err
		}
		if _, err := tx.Exec(`UPDATE tasks SET series_stopped_at=?,seq=?,updated_at=? WHERE id=? AND user_id=?`, nowStr, seq2, nowStr, rootID, userID); err != nil {
			return Task{}, err
		}
	}
	t, err := getTaskTx(tx, userID, id)
	if err != nil {
		return Task{}, err
	}
	if err := tx.Commit(); err != nil {
		return Task{}, err
	}
	seqCur, _ := s.CurrentSeq()
	s.notify(seqCur)
	return t, nil
}

func (s *Store) ResumeSeries(userID, id int64) (Task, error) {
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return Task{}, err
	}
	defer tx.Rollback()
	cur, err := getTaskTx(tx, userID, id)
	if err != nil {
		return Task{}, err
	}
	rootID := cur.ID
	if cur.InstanceOfID != nil {
		rootID = *cur.InstanceOfID
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return Task{}, err
	}
	status := cur.Status
	if status == "skipped" {
		status = "open"
	}
	if _, err := tx.Exec(`UPDATE tasks SET series_stopped_at=NULL,status=?,seq=?,updated_at=? WHERE id=? AND user_id=?`, status, seq, nowStr, id, userID); err != nil {
		return Task{}, err
	}
	if rootID != id {
		seq2, err := nextSeq(tx)
		if err != nil {
			return Task{}, err
		}
		var rootStatus sql.NullString
		if err := tx.QueryRow(`SELECT status FROM tasks WHERE id=? AND user_id=?`, rootID, userID).Scan(&rootStatus); err != nil {
			return Task{}, err
		}
		rStatus := rootStatus.String
		if rStatus == "skipped" {
			rStatus = "open"
		}
		if _, err := tx.Exec(`UPDATE tasks SET series_stopped_at=NULL,status=?,seq=?,updated_at=? WHERE id=? AND user_id=?`, rStatus, seq2, nowStr, rootID, userID); err != nil {
			return Task{}, err
		}
	}
	t, err := getTaskTx(tx, userID, id)
	if err != nil {
		return Task{}, err
	}
	if err := tx.Commit(); err != nil {
		return Task{}, err
	}
	seqCur, _ := s.CurrentSeq()
	s.notify(seqCur)
	return t, nil
}
