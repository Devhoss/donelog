package store

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

var ErrTelegram = errors.New("telegram error")

type TelegramError struct {
	StatusCode int
	Message    string
}

func (e *TelegramError) Error() string {
	return fmt.Sprintf("telegram %d: %s", e.StatusCode, e.Message)
}

type HTTPDoer interface {
	Do(req *http.Request) (*http.Response, error)
}

type TelegramClient struct {
	HTTP    HTTPDoer
	BaseURL string
}

func NewTelegramClient() *TelegramClient {
	base := strings.TrimRight(os.Getenv("DONELOG_TELEGRAM_API_BASE"), "/")
	if base == "" {
		base = "https://api.telegram.org"
	}
	return &TelegramClient{HTTP: &http.Client{Timeout: 10 * time.Second}, BaseURL: base}
}

func IsRetryable(err error) bool {
	if err == nil {
		return false
	}
	var te *TelegramError
	if errors.As(err, &te) {
		return te.StatusCode >= 500
	}
	if errors.Is(err, ErrTelegram) {
		return false
	}
	return true
}

func Is4xx(err error) bool {
	var te *TelegramError
	if errors.As(err, &te) {
		return te.StatusCode >= 400 && te.StatusCode < 500
	}
	return false
}

func (c *TelegramClient) GetMe(token string) (string, error) {
	url := c.BaseURL + "/bot" + token + "/getMe"
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != 200 {
		return "", &TelegramError{StatusCode: resp.StatusCode, Message: string(body)}
	}
	var out struct {
		OK     bool `json:"ok"`
		Result struct {
			Username string `json:"username"`
		} `json:"result"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		return "", err
	}
	if !out.OK {
		return "", &TelegramError{StatusCode: resp.StatusCode, Message: string(body)}
	}
	return out.Result.Username, nil
}

func (c *TelegramClient) DetectChatID(token string) (string, error) {
	url := c.BaseURL + "/bot" + token + "/getUpdates"
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != 200 {
		return "", &TelegramError{StatusCode: resp.StatusCode, Message: string(body)}
	}
	var out struct {
		OK     bool `json:"ok"`
		Result []struct {
			Message struct {
				Chat struct {
					ID int64 `json:"id"`
				} `json:"chat"`
				Text string `json:"text"`
			} `json:"message"`
			EditedMessage struct {
				Chat struct {
					ID int64 `json:"id"`
				} `json:"chat"`
				Text string `json:"text"`
			} `json:"edited_message"`
		} `json:"result"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		return "", err
	}
	if !out.OK {
		return "", &TelegramError{StatusCode: resp.StatusCode, Message: string(body)}
	}
	var latest string
	for _, u := range out.Result {
		for _, m := range []struct {
			id   int64
			text string
		}{{u.Message.Chat.ID, u.Message.Text}, {u.EditedMessage.Chat.ID, u.EditedMessage.Text}} {
			if m.id == 0 {
				continue
			}
			if strings.HasPrefix(m.text, "/start") {
				return fmt.Sprintf("%d", m.id), nil
			}
			latest = fmt.Sprintf("%d", m.id)
		}
	}
	return latest, nil
}

func (c *TelegramClient) SendMessage(token, chatID, text string) error {
	url := c.BaseURL + "/bot" + token + "/sendMessage"
	payload, _ := json.Marshal(map[string]string{"chat_id": chatID, "text": text, "parse_mode": "HTML", "disable_web_page_preview": "true"})
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != 200 {
		return &TelegramError{StatusCode: resp.StatusCode, Message: string(body)}
	}
	return nil
}

const PasswordResetNotification = "Your DoneLog password was changed and all sessions were revoked. If this was not you, contact your server administrator immediately."

func (s *Store) NotifyPasswordReset(userID int64, tg Sender) error {
	settings, err := s.GetSettings(userID)
	if err != nil {
		return err
	}
	if !settings.TgConnected || settings.TgToken == nil || settings.TgChat == "" {
		return nil
	}
	return tg.SendMessage(*settings.TgToken, settings.TgChat, PasswordResetNotification)
}

type Sender interface {
	SendMessage(token, chatID, text string) error
}

func (s *Store) ConnectTelegram(userID int64, token, chatID string, tg *TelegramClient) (PublicSettings, error) {
	token = strings.TrimSpace(token)
	chatID = strings.TrimSpace(chatID)
	if token == "" {
		return PublicSettings{}, fmt.Errorf("%w: token required", ErrBadRequest)
	}
	if chatID == "" {
		detected, derr := tg.DetectChatID(token)
		if derr != nil {
			return PublicSettings{}, fmt.Errorf("%w: %v", ErrTelegram, derr)
		}
		chatID = detected
	}
	if chatID == "" {
		return PublicSettings{}, fmt.Errorf("%w: no chat found — send /start to your bot first, then connect again", ErrBadRequest)
	}
	username, err := tg.GetMe(token)
	if err != nil {
		return PublicSettings{}, fmt.Errorf("%w: %v", ErrTelegram, err)
	}
	if err := tg.SendMessage(token, chatID, "DoneLog connected"); err != nil {
		return PublicSettings{}, fmt.Errorf("%w: %v", ErrTelegram, err)
	}
	bot := username
	if bot != "" && !strings.HasPrefix(bot, "@") {
		bot = "@" + bot
	}
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return PublicSettings{}, err
	}
	defer tx.Rollback()
	exec := func(q string, args ...any) (sql.Result, error) { return tx.Exec(q, args...) }
	if err := ensureUserSettingsTx(exec, userID); err != nil {
		return PublicSettings{}, err
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return PublicSettings{}, err
	}
	if _, err := tx.Exec(`UPDATE user_settings SET tg_token=?,tg_bot=?,tg_chat=?,tg_connected=1,seq=?,updated_at=? WHERE user_id=?`, token, bot, chatID, seq, nowStr, userID); err != nil {
		return PublicSettings{}, err
	}
	row := tx.QueryRow(`SELECT `+userSettingsColumns+` FROM user_settings WHERE user_id=?`, userID)
	st, err := scanSettings(row)
	if err != nil {
		return PublicSettings{}, err
	}
	if err := tx.Commit(); err != nil {
		return PublicSettings{}, err
	}
	s.notify(seq)
	return st.Public(), nil
}

func (s *Store) DisconnectTelegram(userID int64) (PublicSettings, error) {
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return PublicSettings{}, err
	}
	defer tx.Rollback()
	exec := func(q string, args ...any) (sql.Result, error) { return tx.Exec(q, args...) }
	if err := ensureUserSettingsTx(exec, userID); err != nil {
		return PublicSettings{}, err
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return PublicSettings{}, err
	}
	if _, err := tx.Exec(`UPDATE user_settings SET tg_token=NULL,tg_connected=0,seq=?,updated_at=? WHERE user_id=?`, seq, nowStr, userID); err != nil {
		return PublicSettings{}, err
	}
	row := tx.QueryRow(`SELECT `+userSettingsColumns+` FROM user_settings WHERE user_id=?`, userID)
	st, err := scanSettings(row)
	if err != nil {
		return PublicSettings{}, err
	}
	if err := tx.Commit(); err != nil {
		return PublicSettings{}, err
	}
	s.notify(seq)
	return st.Public(), nil
}
