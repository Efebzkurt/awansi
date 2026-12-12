package winres

import (
	"bytes"
	"debug/pe"
	"encoding/binary"
	"image"
	"image/color"
	"strings"
	"testing"
	"unicode/utf16"
)

func logo() image.Image {
	img := image.NewNRGBA(image.Rect(0, 0, 128, 128))
	for y := 0; y < 128; y++ {
		for x := 0; x < 128; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: 200, G: uint8(x), B: uint8(y), A: 255})
		}
	}
	return img
}

// find follows the resource tree from the section's start, type then id
// then the one language, to the data, as Windows does in the program.
func find(t *testing.T, sec []byte, typ, id uint32) []byte {
	t.Helper()
	le := binary.LittleEndian
	look := func(dir int, want uint32) uint32 {
		count := int(le.Uint16(sec[dir+12:]) + le.Uint16(sec[dir+14:]))
		for i := 0; i < count; i++ {
			e := dir + 16 + 8*i
			if want == 0 || le.Uint32(sec[e:]) == want {
				return le.Uint32(sec[e+4:])
			}
		}
		t.Fatalf("no entry %d in the directory at %d", want, dir)
		return 0
	}
	sub := look(0, typ)
	if sub&(1<<31) == 0 {
		t.Fatal("a type's entry does not lead to a directory")
	}
	lang := look(int(sub&^(1<<31)), id)
	entry := look(int(lang&^(1<<31)), 0)
	at, size := le.Uint32(sec[entry:]), le.Uint32(sec[entry+4:])
	return sec[at : at+size]
}

// The object is one a COFF reader takes: one .rsrc section, one relocation
// for each piece of data, and the symbol they are relative to; and the tree
// leads to each resource.
func TestSysoHoldsTheIconManifestAndVersion(t *testing.T) {
	obj, err := Syso(Program{Name: "Awansi", File: "Awansi.exe", Version: "1.9.19-dev", Icon: logo()})
	if err != nil {
		t.Fatal(err)
	}
	f, err := pe.NewFile(bytes.NewReader(obj))
	if err != nil {
		t.Fatal(err)
	}
	if f.Machine != pe.IMAGE_FILE_MACHINE_AMD64 || len(f.Sections) != 1 || f.Sections[0].Name != ".rsrc" {
		t.Fatalf("machine %#x, sections %d", f.Machine, len(f.Sections))
	}
	if len(f.Symbols) != 1 || f.Symbols[0].Name != ".rsrc" || f.Symbols[0].SectionNumber != 1 {
		t.Fatalf("symbols: %+v", f.Symbols)
	}
	resources := len(iconSizes) + 3
	if got := len(f.Sections[0].Relocs); got != resources {
		t.Fatalf("%d relocations for %d resources", got, resources)
	}
	for _, r := range f.Sections[0].Relocs {
		if r.Type != 3 || r.SymbolTableIndex != 0 {
			t.Fatalf("relocation %+v", r)
		}
	}
	sec, err := f.Sections[0].Data()
	if err != nil {
		t.Fatal(err)
	}

	m := string(find(t, sec, rtManifest, 1))
	for _, want := range []string{`level="asInvoker"`, `permonitorv2`, `version="1.9.19.0"`, `Common-Controls`} {
		if !strings.Contains(m, want) {
			t.Fatalf("the manifest has no %s:\n%s", want, m)
		}
	}

	group := find(t, sec, rtGroupIcon, 1)
	if n := binary.LittleEndian.Uint16(group[4:]); int(n) != len(iconSizes) {
		t.Fatalf("the icon group lists %d pictures", n)
	}
	for i, size := range iconSizes {
		e := group[6+14*i:]
		id := binary.LittleEndian.Uint16(e[12:])
		pic := find(t, sec, rtIcon, uint32(id))
		if !bytes.HasPrefix(pic, []byte("\x89PNG")) || int(binary.LittleEndian.Uint32(e[8:])) != len(pic) {
			t.Fatalf("icon %d is not the PNG its group entry says", size)
		}
		if int(e[0]) != size {
			t.Fatalf("entry %d says %d pixels, not %d", i, e[0], size)
		}
	}

	v := find(t, sec, rtVersion, 1)
	if int(binary.LittleEndian.Uint16(v)) != len(v) {
		t.Fatalf("the version block says %d bytes and is %d", binary.LittleEndian.Uint16(v), len(v))
	}
	words := make([]uint16, len(v)/2)
	for i := range words {
		words[i] = binary.LittleEndian.Uint16(v[2*i:])
	}
	all := string(utf16.Decode(words))
	for _, want := range []string{"VS_VERSION_INFO", "StringFileInfo", "FileDescription", "Awansi.exe", "1.9.19-dev", "Translation"} {
		if !strings.Contains(all, want) {
			t.Fatalf("the version block has no %q", want)
		}
	}
	fixed := bytes.Index(v, []byte{0xBD, 0x04, 0xEF, 0xFE})
	if fixed < 0 || fixed%4 != 0 {
		t.Fatalf("the fixed version is at %d", fixed)
	}
	if ms := binary.LittleEndian.Uint32(v[fixed+8:]); ms != 1<<16|9 {
		t.Fatalf("file version %#x, want 1.9", ms)
	}
}

func TestNumbersReadTheRelease(t *testing.T) {
	for in, want := range map[string][4]uint16{
		"1.9.19":     {1, 9, 19, 0},
		"1.9.19-dev": {1, 9, 19, 0},
		"2.0":        {2, 0, 0, 0},
	} {
		got, err := numbers(in)
		if err != nil || got != want {
			t.Fatalf("%s: %v %v", in, got, err)
		}
	}
	if _, err := numbers("one.two"); err == nil {
		t.Fatal("a version that is not numbers was taken")
	}
}
