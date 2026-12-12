package server

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"
)

// SetOpenURL gives the daemon a way to open a page in the user's own
// browser, which only the desktop app has. Its window is a webview with no
// wallet extensions, and a link it opens itself lands in a bare popup; so
// in the app, a link to another site and the wallet's connect go out
// through POST /api/desktop/open. Without it the route does not exist.
func (s *Server) SetOpenURL(open func(string) error) { s.openURL = open }

// outsideURL is whether u may be handed to the user's browser: a web page on
// the internet over https, or this terminal itself. Never a file, a script or
// another program's protocol, which the browser would hand on to Windows.
func outsideURL(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil {
		return "", errors.New("not a web address")
	}
	switch u.Scheme {
	case "https":
	case "http":
		host := u.Hostname()
		if ip := net.ParseIP(host); (ip == nil || !ip.IsLoopback()) && !strings.EqualFold(host, "localhost") {
			return "", errors.New("only this terminal is opened over http")
		}
	default:
		return "", errors.New("only http and https addresses are opened")
	}
	return u.String(), nil
}

func (s *Server) handleOpenOutside(c *gin.Context) {
	var body struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)).Decode(&body); err != nil {
		writeErr(c.Writer, http.StatusBadRequest, "expected {\"url\": ...}")
		return
	}
	u, err := outsideURL(body.URL)
	if err != nil {
		writeErr(c.Writer, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.openURL(u); err != nil {
		writeErr(c.Writer, http.StatusInternalServerError, "the browser could not be opened: "+err.Error())
		return
	}
	c.Status(http.StatusNoContent)
}
