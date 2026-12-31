/** Places to choose from; any other can be typed in as latitude and longitude. */

export type Place = { name: string; region: string; latitude: number; longitude: number; timeZone: string };

/** Name, region, latitude, longitude; grouped by time zone. */
const BY_ZONE: Record<string, Array<[string, string, number, number]>> = {
  "America/New_York": [
    ["New York", "New York", 40.7, -74.0],
    ["Southampton", "New York", 40.9, -72.4],
    ["Greenwich", "Connecticut", 41.0, -73.6],
    ["Boston", "Massachusetts", 42.4, -71.1],
    ["Nantucket", "Massachusetts", 41.3, -70.1],
    ["Philadelphia", "Pennsylvania", 40.0, -75.2],
    ["Washington", "District of Columbia", 38.9, -77.0],
    ["Atlanta", "Georgia", 33.7, -84.4],
    ["Miami", "Florida", 25.8, -80.2],
    ["Palm Beach", "Florida", 26.7, -80.0],
    ["Naples", "Florida", 26.1, -81.8],
  ],
  "America/Chicago": [
    ["Chicago", "Illinois", 41.9, -87.6],
    ["Nashville", "Tennessee", 36.2, -86.8],
    ["Dallas", "Texas", 32.8, -96.8],
    ["Austin", "Texas", 30.3, -97.7],
    ["Houston", "Texas", 29.8, -95.4],
  ],
  "America/Denver": [
    ["Denver", "Colorado", 39.7, -105.0],
    ["Aspen", "Colorado", 39.2, -106.8],
    ["Jackson", "Wyoming", 43.5, -110.8],
    ["Park City", "Utah", 40.6, -111.5],
  ],
  "America/Phoenix": [["Scottsdale", "Arizona", 33.5, -111.9]],
  "America/Los_Angeles": [
    ["Los Angeles", "California", 34.1, -118.2],
    ["Malibu", "California", 34.0, -118.8],
    ["Montecito", "California", 34.4, -119.6],
    ["San Diego", "California", 32.7, -117.2],
    ["San Francisco", "California", 37.8, -122.4],
    ["Napa", "California", 38.3, -122.3],
    ["Lake Tahoe", "California", 39.1, -120.0],
    ["Las Vegas", "Nevada", 36.2, -115.1],
    ["Seattle", "Washington", 47.6, -122.3],
  ],
  "Pacific/Honolulu": [["Honolulu", "Hawaii", 21.3, -157.9]],
  "America/Toronto": [
    ["Toronto", "Canada", 43.7, -79.4],
    ["Montreal", "Canada", 45.5, -73.6],
  ],
  "America/Vancouver": [["Vancouver", "Canada", 49.3, -123.1]],
  "America/Mexico_City": [["Mexico City", "Mexico", 19.4, -99.1]],
  "America/Cancun": [["Tulum", "Mexico", 20.2, -87.5]],
  "America/Mazatlan": [["Los Cabos", "Mexico", 22.9, -109.9]],
  "America/Santo_Domingo": [["Punta Cana", "Dominican Republic", 18.6, -68.4]],
  "America/Puerto_Rico": [["San Juan", "Puerto Rico", 18.5, -66.1]],
  "America/Bogota": [["Bogotá", "Colombia", 4.6, -74.1]],
  "America/Sao_Paulo": [["São Paulo", "Brazil", -23.6, -46.6]],
  "America/Argentina/Buenos_Aires": [["Buenos Aires", "Argentina", -34.6, -58.4]],
  "Europe/London": [["London", "United Kingdom", 51.5, -0.1]],
  "Europe/Paris": [
    ["Paris", "France", 48.9, 2.3],
    ["Saint-Tropez", "France", 43.3, 6.6],
  ],
  "Europe/Monaco": [["Monaco", "Monaco", 43.7, 7.4]],
  "Europe/Zurich": [
    ["Geneva", "Switzerland", 46.2, 6.1],
    ["Zurich", "Switzerland", 47.4, 8.5],
  ],
  "Europe/Berlin": [["Berlin", "Germany", 52.5, 13.4]],
  "Europe/Vienna": [["Vienna", "Austria", 48.2, 16.4]],
  "Europe/Rome": [
    ["Milan", "Italy", 45.5, 9.2],
    ["Rome", "Italy", 41.9, 12.5],
  ],
  "Europe/Madrid": [
    ["Madrid", "Spain", 40.4, -3.7],
    ["Barcelona", "Spain", 41.4, 2.2],
  ],
  "Europe/Lisbon": [["Lisbon", "Portugal", 38.7, -9.1]],
  "Europe/Athens": [["Athens", "Greece", 38.0, 23.7]],
  "Europe/Copenhagen": [["Copenhagen", "Denmark", 55.7, 12.6]],
  "Europe/Stockholm": [["Stockholm", "Sweden", 59.3, 18.1]],
  "Atlantic/Reykjavik": [["Reykjavik", "Iceland", 64.1, -21.9]],
  "Europe/Istanbul": [["Istanbul", "Türkiye", 41.0, 29.0]],
  "Asia/Dubai": [["Dubai", "United Arab Emirates", 25.2, 55.3]],
  "Asia/Riyadh": [["Riyadh", "Saudi Arabia", 24.7, 46.7]],
  "Asia/Kolkata": [["Mumbai", "India", 19.0, 72.8]],
  "Asia/Singapore": [["Singapore", "Singapore", 1.3, 103.8]],
  "Asia/Hong_Kong": [["Hong Kong", "China", 22.3, 114.2]],
  "Asia/Shanghai": [["Shanghai", "China", 31.2, 121.5]],
  "Asia/Tokyo": [["Tokyo", "Japan", 35.7, 139.7]],
  "Africa/Johannesburg": [["Cape Town", "South Africa", -33.9, 18.4]],
  "Australia/Sydney": [["Sydney", "Australia", -33.9, 151.2]],
  "Australia/Melbourne": [["Melbourne", "Australia", -37.8, 145.0]],
  "Pacific/Auckland": [["Auckland", "New Zealand", -36.8, 174.8]],
};

export const PLACES: Place[] = Object.entries(BY_ZONE).flatMap(([timeZone, places]) =>
  places.map(([name, region, latitude, longitude]) => ({ name, region, latitude, longitude, timeZone })),
);

/** "New York" or "Greenwich, Connecticut": cities known by their name alone keep it alone. */
export const placeLabel = ({ name, region }: Pick<Place, "name" | "region">) => (name === region ? name : `${name}, ${region}`);
