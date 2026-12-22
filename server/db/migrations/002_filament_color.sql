-- 002_filament_color.sql – color value of a filament (phase 11)
--
-- `color` stays the free-text name ("Jade White"); color_hex is the value for the swatch and
-- for matching imported slicer files, stored as "#RRGGBB" in upper case.

ALTER TABLE filaments ADD COLUMN color_hex TEXT
  CHECK (
    color_hex IS NULL
    OR color_hex GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'
  );
