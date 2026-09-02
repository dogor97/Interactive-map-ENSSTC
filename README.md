# Interactive Map ENSSTC

This map allows the Escuela Normal Superior "Sady Tobón Calle" community and graduates to view where members of the school community work and live.

## Run locally

```bash
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). The API is available at `/api/teachers`.

## Public point submissions

Visitors can select **Add your point**, complete the required personal and work information, and place the marker by clicking the map. They can adjust the latitude and longitude manually before submitting. The submission is saved in `data/pending-entries.json` and appears as a blue point until an admin verifies it. After verification, it is moved to `data/verified-entries.json` and appears green.

The submission form collects personal contact information. Protect the data files and use HTTPS when deploying the map publicly.

## Data and geocoding

The server reads the published Google Sheet CSV and searches using `workplace, town, Colombia`, falling back to the town when a workplace cannot be found. Rows without a workplace or town are excluded.