# Site check flood calibration

Sets `flood` in `data/sthal.json`: the yearly chance that water reaches a 30 m cell, by EC JRC river flood class and height above the nearest drain (HAND).

1. Download the Microsoft AI for Good Sentinel-1 flood records (MIT licence) for each 3° region into `RADAR_DIR/{TILE}.parquet`, from
   `https://huggingface.co/datasets/ai-for-good-lab/ai4g-flood-dataset/resolve/main/{N21}/{N21E072}/{N21E072}-post-processing.parquet`.
   Regions used: N09E075 N12E078 N15E081 N18E072 N18E084 N21E072 N21E084 N24E081 N24E084 N27E081 N30E075, and N24E090 N27E093 (Assam, for the detection curve). About 9 GB.
2. `python val_jrc.py RADAR_DIR OUT TILE ...` counts radar flood years per 90 m cell and reads the JRC depth maps, JRC/Google water occurrence and HAND for a 400,000-cell sample.
   Set `GDAL_HTTP_TIMEOUT=60 GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR` first. About 4 minutes a region.
3. `python assam_p.py N24E090 N27E093` looks up our Assam model's chance at the Assam sample cells.
4. `python cal_flood.py OUT` prints the detection curve, the table and the leave-one-region-out check, and writes `OUT/cal_final.json`. Copy `cls`, `hand`, `lo`, `mid`, `hi`, `detect` and `factors` into `data/sthal.json`.

Needs numpy, pyarrow, rasterio, scikit-learn, pillow. Results are published on `method.html` under "How good is the flood estimate?".
