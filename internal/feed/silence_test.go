package feed

import "testing"

// The case these exist for: a venue socket that is still open in this process
// and has not carried a frame for a minute. Nothing logs it today. The
// reconnect logs a socket that closed, and a socket that never closes never
// reaches that line, so the daemon's own record of an outage the terminal was
// showing is empty.

func TestAnOpenSocketThatHasStoppedDeliveringIsReportedOnce(t *testing.T) {
	quiet, ev := silenceStep(false, &Status{Connected: true, Stale: true, AgeMS: 47_000})
	if !quiet {
		t.Fatal("a connected socket that is stale is a silent socket")
	}
	if ev != silenceBegan {
		t.Errorf("the first stale status gives %v, want silenceBegan", ev)
	}

	// Status goes out four times a second. One line per outage, not four.
	quiet, ev = silenceStep(quiet, &Status{Connected: true, Stale: true, AgeMS: 47_250})
	if !quiet {
		t.Error("the socket is still silent")
	}
	if ev != silenceNone {
		t.Errorf("the second stale status gives %v, want silenceNone", ev)
	}
}

func TestASocketThatSpeaksAgainIsReportedRecovered(t *testing.T) {
	quiet, ev := silenceStep(true, &Status{Connected: true, Stale: false, AgeMS: 120})
	if quiet {
		t.Error("a socket delivering frames is not silent")
	}
	if ev != silenceEnded {
		t.Errorf("recovery gives %v, want silenceEnded", ev)
	}

	_, ev = silenceStep(false, &Status{Connected: true, Stale: false, AgeMS: 120})
	if ev != silenceNone {
		t.Errorf("a healthy socket gives %v, want silenceNone", ev)
	}
}

// A closed socket is somebody else's line. wsconn logs the disconnect and the
// retry with the error that caused it, so reporting it here would be the same
// outage said twice, and the distinction is the whole point: silence while
// connected is the failure nothing else notices.
func TestADisconnectedSocketIsNotReportedAsSilent(t *testing.T) {
	quiet, ev := silenceStep(false, &Status{Connected: false, Stale: true, AgeMS: 90_000})
	if quiet {
		t.Error("a socket that is not connected is not a silent socket")
	}
	if ev != silenceNone {
		t.Errorf("a disconnected socket gives %v, want silenceNone", ev)
	}
}

// And a feed that has just been built has no sockets at all, so its status
// says nothing either way. That must not read as an outage.
func TestAFeedWithNoConnectionsYetIsNotReportedAsSilent(t *testing.T) {
	quiet, ev := silenceStep(false, &Status{})
	if quiet || ev != silenceNone {
		t.Errorf("a feed with no sockets gives quiet=%v %v, want false and silenceNone", quiet, ev)
	}
	if _, ev := silenceStep(false, nil); ev != silenceNone {
		t.Errorf("no status at all gives %v, want silenceNone", ev)
	}
}
