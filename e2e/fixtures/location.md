# Synthetic location fixtures

No personal media. The four still images are 96×64 solid colour `#2d7991`, encoded with Sharp 0.35.5. Both videos derive from `clip.mp4`, whose generation command is in `video.spec.ts`. The `.mov` has its same-length `ftyp` brands changed to `qt  ` so ExifTool identifies it as Apple QuickTime, without changing samples or offsets.

ExifTool 13.59 commands, run from the repository root:

```powershell
exiftool -overwrite_original -GPSLatitude=48.8584 -GPSLatitudeRef=N -GPSLongitude=2.2945 -GPSLongitudeRef=E -Orientation#=6 e2e/fixtures/location.jpg e2e/fixtures/location.png e2e/fixtures/location.webp
exiftool -overwrite_original "-XMP-exif:GPSLatitude=48.8584 N" "-XMP-exif:GPSLongitude=2.2945 E" e2e/fixtures/location.jpg e2e/fixtures/location.png e2e/fixtures/location.webp e2e/fixtures/location.gif
exiftool -overwrite_original "-Keys:GPSCoordinates=48.8584, 2.2945" "-UserData:GPSCoordinates=48.8584, 2.2945" "-XMP-exif:GPSLatitude=48.8584 N" "-XMP-exif:GPSLongitude=2.2945 E" e2e/fixtures/location.mp4 e2e/fixtures/location.mov
exiftool -ee -G1 -a -gps:all -location:all -xmp:all e2e/fixtures/location.*
```

Each fixture was checked with the last command before use. JPEG, PNG and WebP carry EXIF GPS and Orientation 6 as well as XMP GPS. GIF carries XMP GPS. Both videos carry UserData and Keys GPS coordinates plus XMP GPS.

The MOV brand change used this byte-only command after copying `clip.mp4`:

```powershell
bun --no-env-file -e "const p='e2e/fixtures/location.mov'; const b=Buffer.from(await Bun.file(p).arrayBuffer()); b.write('qt  ',8,'ascii'); for(let i=16;i<b.readUInt32BE(0);i+=4)b.write('qt  ',i,'ascii'); await Bun.write(p,b);"
```
