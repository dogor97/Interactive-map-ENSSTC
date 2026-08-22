# Interactive Map ENSSTC

This map allows the Escuela Normal Superior "Sady Tobón Calle" community and graduates to view where members of the school community work and live.

## Run locally

```bash
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). The API is available at `/api/teachers`.

## Data and geocoding

The server reads the published Google Sheet CSV and searches using `workplace, town, Colombia`, falling back to the town when a workplace cannot be found. Rows without a workplace or town are excluded.