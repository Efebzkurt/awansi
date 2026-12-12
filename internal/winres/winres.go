// Package winres writes the Windows resources of a program, its icon, its
// manifest and its version details, as a .syso object file. go build links
// any .syso in a main package's folder into the program by itself, so the
// file put beside main.go is the whole step: no resource compiler needed.
//
// It is the few resource kinds Awansi uses, written from the formats
// Microsoft documents: a COFF object with one .rsrc section holding the
// resource tree, its data entries made relative to the image by
// IMAGE_REL_AMD64_ADDR32NB relocations, which is what Go's linker reads from
// a resource object.
package winres

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
)

// The resource types written here.
const (
	rtIcon      = 3
	rtVersion   = 16
	rtGroupIcon = 14
	rtManifest  = 24
)

// english is the language every resource is filed under, en-US.
const english = 0x0409

// Program is what a program's resources say about it.
type Program struct {
	// Name is its product name and the description Windows shows for it,
	// in Task Manager among other places.
	Name string
	// File is its file name, Awansi.exe.
	File string
	// Version is its release, as internal/version has it: 1.9.19 or
	// 1.9.19-dev. Anything after the numbers is left out of the numeric
	// version and kept in the text one.
	Version string
	// Icon is a square picture, a PNG of 128 pixels or more.
	Icon image.Image
}

// iconSizes are the sizes the icon is drawn at: Explorer, the Start menu,
// the taskbar and Installed apps each pick the nearest one.
var iconSizes = []int{16, 20, 24, 32, 40, 48, 64, 128}

// Syso writes p's resources as an amd64 object file.
func Syso(p Program) ([]byte, error) {
	nums, err := numbers(p.Version)
	if err != nil {
		return nil, err
	}
	var res []resource
	group := new(bytes.Buffer)
	binary.Write(group, binary.LittleEndian, [3]uint16{0, 1, uint16(len(iconSizes))})
	for i, size := range iconSizes {
		pic := new(bytes.Buffer)
		if err := png.Encode(pic, scale(p.Icon, size)); err != nil {
			return nil, err
		}
		id := uint16(i + 1)
		res = append(res, resource{rtIcon, id, pic.Bytes()})
		side := byte(size)
		if size >= 256 {
			side = 0
		}
		group.Write([]byte{side, side, 0, 0})
		binary.Write(group, binary.LittleEndian, struct {
			Planes, Bits uint16
			Bytes        uint32
			ID           uint16
		}{1, 32, uint32(pic.Len()), id})
	}
	res = append(res,
		resource{rtGroupIcon, 1, group.Bytes()},
		resource{rtVersion, 1, versionInfo(p, nums)},
		resource{rtManifest, 1, []byte(manifest(p, nums))},
	)
	return object(res), nil
}

type resource struct {
	typ, id uint16
	data    []byte
}

// object lays the resources out as a COFF file: header, the one section's
// header, the section (the tree, then the data entries, then the data), its
// relocations, and the symbol they are relative to.
func object(res []resource) []byte {
	sort.Slice(res, func(i, j int) bool {
		if res[i].typ != res[j].typ {
			return res[i].typ < res[j].typ
		}
		return res[i].id < res[j].id
	})
	var types []uint16
	byType := map[uint16][]int{}
	for i, r := range res {
		if len(byType[r.typ]) == 0 {
			types = append(types, r.typ)
		}
		byType[r.typ] = append(byType[r.typ], i)
	}

	// Where each part of the section goes.
	const dirHead, dirEntry, dataEntry = 16, 8, 16
	typeDir := map[uint16]int{}
	off := dirHead + dirEntry*len(types)
	for _, t := range types {
		typeDir[t] = off
		off += dirHead + dirEntry*len(byType[t])
	}
	langDir := make([]int, len(res))
	for i := range res {
		langDir[i] = off
		off += dirHead + dirEntry
	}
	entry := make([]int, len(res))
	for i := range res {
		entry[i] = off
		off += dataEntry
	}
	data := make([]int, len(res))
	for i, r := range res {
		off = align(off, 8)
		data[i] = off
		off += len(r.data)
	}
	section := make([]byte, align(off, 8))

	le := binary.LittleEndian
	dir := func(at, count int) int {
		le.PutUint16(section[at+14:], uint16(count))
		return at + dirHead
	}
	const sub = 1 << 31
	at := dir(0, len(types))
	for _, t := range types {
		le.PutUint32(section[at:], uint32(t))
		le.PutUint32(section[at+4:], uint32(typeDir[t])|sub)
		at += dirEntry
		e := dir(typeDir[t], len(byType[t]))
		for _, i := range byType[t] {
			le.PutUint32(section[e:], uint32(res[i].id))
			le.PutUint32(section[e+4:], uint32(langDir[i])|sub)
			e += dirEntry
		}
	}
	var relocs []uint32
	for i, r := range res {
		l := dir(langDir[i], 1)
		le.PutUint32(section[l:], english)
		le.PutUint32(section[l+4:], uint32(entry[i]))
		// The data's place, made an address in the program by the linker.
		le.PutUint32(section[entry[i]:], uint32(data[i]))
		le.PutUint32(section[entry[i]+4:], uint32(len(r.data)))
		relocs = append(relocs, uint32(entry[i]))
		copy(section[data[i]:], r.data)
	}

	const fileHead, sectionHead, reloc, symbol = 20, 40, 10, 18
	start := fileHead + sectionHead
	relocAt := start + len(section)
	symbolsAt := relocAt + reloc*len(relocs)

	out := new(bytes.Buffer)
	binary.Write(out, le, struct {
		Machine                        uint16
		Sections                       uint16
		Time, Symbols, SymbolCount     uint32
		OptionalHeader, Characteristic uint16
	}{0x8664, 1, 0, uint32(symbolsAt), 1, 0, 0})
	binary.Write(out, le, struct {
		Name                                    [8]byte
		VirtualSize, VirtualAddress, Size, Data uint32
		Relocations, LineNumbers                uint32
		RelocationCount, LineNumberCount        uint16
		Characteristics                         uint32
	}{name8(".rsrc"), 0, 0, uint32(len(section)), uint32(start), uint32(relocAt), 0, uint16(len(relocs)), 0,
		0x40000040}) // initialised data, readable
	out.Write(section)
	for _, r := range relocs {
		binary.Write(out, le, struct {
			Address, Symbol uint32
			Type            uint16
		}{r, 0, 3}) // IMAGE_REL_AMD64_ADDR32NB, relative to the image
	}
	binary.Write(out, le, struct {
		Name         [8]byte
		Value        uint32
		Section      int16
		Type         uint16
		Class, Extra uint8
	}{name8(".rsrc"), 0, 1, 0, 3, 0}) // the section's own static symbol
	binary.Write(out, le, uint32(4)) // an empty string table
	return out.Bytes()
}

// numbers reads the four numbers Windows keeps of a version from 1.9.19 or
// 1.9.19-dev.
func numbers(v string) ([4]uint16, error) {
	var n [4]uint16
	core, _, _ := strings.Cut(v, "-")
	parts := strings.Split(core, ".")
	if len(parts) > 4 {
		return n, fmt.Errorf("version %q has more than four numbers", v)
	}
	for i, s := range parts {
		x, err := strconv.ParseUint(s, 10, 16)
		if err != nil {
			return n, fmt.Errorf("version %q: %w", v, err)
		}
		n[i] = uint16(x)
	}
	return n, nil
}

func dotted(n [4]uint16) string {
	return fmt.Sprintf("%d.%d.%d.%d", n[0], n[1], n[2], n[3])
}

// manifest asks for no administrator (a program named setup is otherwise
// taken for an installer and elevated), sharp drawing on every monitor's
// scale, long paths, and the current look of Windows' own dialogs.
func manifest(p Program, n [4]uint16) string {
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="` + strings.ReplaceAll(p.Name, " ", ".") + `" version="` + dotted(n) + `" processorArchitecture="amd64"/>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">permonitorv2,permonitor</dpiAwareness>
      <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
    </windowsSettings>
  </application>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/>
    </dependentAssembly>
  </dependency>
</assembly>
`
}

// versionInfo is the VS_VERSIONINFO block Explorer's Details tab and Task
// Manager read: a tree of nodes, each its length, its value's length, its
// kind, its key in UTF-16, and then its value and its children, each on a
// four-byte boundary.
func versionInfo(p Program, n [4]uint16) []byte {
	fixed := new(bytes.Buffer)
	ms, ls := uint32(n[0])<<16|uint32(n[1]), uint32(n[2])<<16|uint32(n[3])
	binary.Write(fixed, binary.LittleEndian, [13]uint32{
		0xFEEF04BD, 0x00010000, // signature, structure version
		ms, ls, ms, ls, // file and product version
		0x3F, 0, // flags mask, flags
		0x00040004, // VOS_NT_WINDOWS32
		1, 0,       // VFT_APP, no subtype
		0, 0, // no date
	})
	text := func(key, value string) vnode {
		v := utf16z(value)
		return vnode{key: key, text: true, value: v, valueLen: uint16(len(v) / 2)}
	}
	return vnode{
		key: "VS_VERSION_INFO", value: fixed.Bytes(), valueLen: uint16(fixed.Len()),
		kids: []vnode{
			{key: "StringFileInfo", text: true, kids: []vnode{{key: "040904B0", text: true, kids: []vnode{
				text("CompanyName", "Awansi"),
				text("FileDescription", p.Name),
				text("FileVersion", p.Version),
				text("InternalName", strings.TrimSuffix(p.File, ".exe")),
				text("OriginalFilename", p.File),
				text("ProductName", "Awansi"),
				text("ProductVersion", p.Version),
			}}}},
			{key: "VarFileInfo", text: true, kids: []vnode{
				{key: "Translation", value: []byte{0x09, 0x04, 0xB0, 0x04}, valueLen: 4},
			}},
		},
	}.bytes()
}

type vnode struct {
	key      string
	text     bool
	value    []byte
	valueLen uint16
	kids     []vnode
}

func (n vnode) bytes() []byte {
	b := make([]byte, 6)
	b = append(b, utf16z(n.key)...)
	b = pad4(b)
	b = append(b, n.value...)
	for _, k := range n.kids {
		b = pad4(b)
		b = append(b, k.bytes()...)
	}
	binary.LittleEndian.PutUint16(b[0:], uint16(len(b)))
	binary.LittleEndian.PutUint16(b[2:], n.valueLen)
	if n.text {
		binary.LittleEndian.PutUint16(b[4:], 1)
	}
	return b
}

func utf16z(s string) []byte {
	u := append(utf16.Encode([]rune(s)), 0)
	b := make([]byte, 2*len(u))
	for i, c := range u {
		binary.LittleEndian.PutUint16(b[2*i:], c)
	}
	return b
}

func pad4(b []byte) []byte {
	for len(b)%4 != 0 {
		b = append(b, 0)
	}
	return b
}

func align(n, to int) int { return (n + to - 1) / to * to }

func name8(s string) (b [8]byte) {
	copy(b[:], s)
	return b
}

// scale draws src at size by size, each pixel the average of an eight by
// eight grid of points over the part of src it covers, so a small icon is
// smoothed rather than picked from every nth pixel.
func scale(src image.Image, size int) image.Image {
	b := src.Bounds()
	if b.Dx() == size && b.Dy() == size {
		return src
	}
	dst := image.NewNRGBA(image.Rect(0, 0, size, size))
	const grid = 8
	sx, sy := float64(b.Dx())/float64(size), float64(b.Dy())/float64(size)
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			var r, g, bl, a float64
			for j := 0; j < grid; j++ {
				for i := 0; i < grid; i++ {
					px := b.Min.X + int((float64(x)+(float64(i)+0.5)/grid)*sx)
					py := b.Min.Y + int((float64(y)+(float64(j)+0.5)/grid)*sy)
					c := color.NRGBAModel.Convert(src.At(px, py)).(color.NRGBA)
					w := float64(c.A)
					r += float64(c.R) * w
					g += float64(c.G) * w
					bl += float64(c.B) * w
					a += w
				}
			}
			if a == 0 {
				continue
			}
			dst.SetNRGBA(x, y, color.NRGBA{
				R: uint8(r/a + 0.5), G: uint8(g/a + 0.5), B: uint8(bl/a + 0.5),
				A: uint8(a/(grid*grid) + 0.5),
			})
		}
	}
	return dst
}
