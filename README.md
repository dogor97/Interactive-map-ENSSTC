# Interactive Map ENSSTC

This map allows the Escuela Normal Superior "Sady Tobón Calle" community and graduates to view where members of the school community work and live.

## Run locally

```bash
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). The API is available at `/api/teachers`.

## Publish the app

GitHub stores the source code, but GitHub Pages cannot run the Express API. Deploy the complete app to Render:

1. Push this repository to GitHub.
2. Sign in at [render.com](https://render.com) with GitHub.
3. Select **New > Web Service** and choose this repository.
4. Use these settings:
	- **Runtime:** Node
	- **Build command:** `npm install`
	- **Start command:** `npm start`
	- **Plan:** Free
5. Select **Create Web Service**.

Render will provide a public `onrender.com` URL. Share that URL with users. The service must remain online because the browser calls the Express API to load the Google Sheet data.

## Data and geocoding

The server reads the published Google Sheet CSV and searches using `workplace, town, Colombia`, falling back to the town when a workplace cannot be found. Rows without a workplace or town are excluded.