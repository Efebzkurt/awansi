//go:build windows && !desktop

package main

// A setup built without the desktop tag carries nothing to install.
var program []byte
