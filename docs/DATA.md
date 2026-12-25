# Data sources

`tools/build-data.mjs <folder>` turns these downloads into the files in
`public/data` and `public/planets`.

| Local name             | Source                                                                                                           | Licence                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `hyg.csv`              | [HYG Database v4.1](https://github.com/astronexus/HYG-Database) (Hipparcos, Yale, Gliese)                        | CC BY-SA 4.0               |
| `exo.csv`              | [NASA Exoplanet Archive](https://exoplanetarchive.ipac.caltech.edu/), table `pscomppars`                         | Public domain, please cite |
| `etopo.nc`             | NOAA ETOPO1 through [CoastWatch ERDDAP](https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.html), stride 4 | Public domain              |
| `mars16.img`           | NASA MGS MOLA `megt90n000eb.img` (PDS Geosciences)                                                               | Public domain              |
| `moon16.img`           | NASA LRO LOLA `ldem_16.img` (PDS Geosciences)                                                                    | Public domain              |
| `8k_*.jpg`, `ring.png` | [Solar System Scope](https://www.solarsystemscope.com/textures/) through Wikimedia Commons                       | CC BY 4.0                  |

The exoplanet query is
`select pl_name,hostname,sy_dist,ra,dec,st_teff,st_rad,st_mass,st_spectype,pl_orbsmax,pl_orbper,pl_rade,pl_bmasse,pl_eqt,pl_orbeccen,sy_snum from pscomppars where sy_dist is not null`.

Planet positions use the approximate Keplerian elements published by JPL
(valid 1800 to 2050). The galaxy model is described in
`src/galaxy/density.ts`.

The HYG and Solar System Scope licences require attribution. The in-game
credits screen carries it; keep it there.
