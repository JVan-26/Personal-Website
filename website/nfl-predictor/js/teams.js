const NFL_TEAMS = {
  // AFC East
  BUF: { name: 'Buffalo Bills', abbr: 'BUF', city: 'Buffalo', conference: 'AFC', division: 'East', primary: '#00338D', secondary: '#C60C30', coach: 'Sean McDermott', stadium: 'Highmark Stadium', dome: false },
  MIA: { name: 'Miami Dolphins', abbr: 'MIA', city: 'Miami', conference: 'AFC', division: 'East', primary: '#008E97', secondary: '#FC4C02', coach: 'Mike McDaniel', stadium: 'Hard Rock Stadium', dome: false },
  NE:  { name: 'New England Patriots', abbr: 'NE', city: 'New England', conference: 'AFC', division: 'East', primary: '#002244', secondary: '#C60C30', coach: 'Jerod Mayo', stadium: 'Gillette Stadium', dome: false },
  NYJ: { name: 'New York Jets', abbr: 'NYJ', city: 'New York', conference: 'AFC', division: 'East', primary: '#125740', secondary: '#000000', coach: 'Aaron Glenn', stadium: 'MetLife Stadium', dome: false },

  // AFC North
  BAL: { name: 'Baltimore Ravens', abbr: 'BAL', city: 'Baltimore', conference: 'AFC', division: 'North', primary: '#241773', secondary: '#9E7C0C', coach: 'John Harbaugh', stadium: 'M&T Bank Stadium', dome: false },
  CIN: { name: 'Cincinnati Bengals', abbr: 'CIN', city: 'Cincinnati', conference: 'AFC', division: 'North', primary: '#FB4F14', secondary: '#000000', coach: 'Zac Taylor', stadium: 'Paycor Stadium', dome: false },
  CLE: { name: 'Cleveland Browns', abbr: 'CLE', city: 'Cleveland', conference: 'AFC', division: 'North', primary: '#311D00', secondary: '#FF3C00', coach: 'Kevin Stefanski', stadium: 'Huntington Bank Field', dome: false },
  PIT: { name: 'Pittsburgh Steelers', abbr: 'PIT', city: 'Pittsburgh', conference: 'AFC', division: 'North', primary: '#FFB612', secondary: '#101820', coach: 'Mike Tomlin', stadium: 'Acrisure Stadium', dome: false },

  // AFC South
  HOU: { name: 'Houston Texans', abbr: 'HOU', city: 'Houston', conference: 'AFC', division: 'South', primary: '#03202F', secondary: '#A71930', coach: 'DeMeco Ryans', stadium: 'NRG Stadium', dome: true },
  IND: { name: 'Indianapolis Colts', abbr: 'IND', city: 'Indianapolis', conference: 'AFC', division: 'South', primary: '#002C5F', secondary: '#A2AAAD', coach: 'Shane Steichen', stadium: 'Lucas Oil Stadium', dome: true },
  JAX: { name: 'Jacksonville Jaguars', abbr: 'JAX', city: 'Jacksonville', conference: 'AFC', division: 'South', primary: '#006778', secondary: '#9F792C', coach: 'Liam Coen', stadium: 'EverBank Stadium', dome: false },
  TEN: { name: 'Tennessee Titans', abbr: 'TEN', city: 'Tennessee', conference: 'AFC', division: 'South', primary: '#0C2340', secondary: '#4B92DB', coach: 'Brian Callahan', stadium: 'Nissan Stadium', dome: false },

  // AFC West
  DEN: { name: 'Denver Broncos', abbr: 'DEN', city: 'Denver', conference: 'AFC', division: 'West', primary: '#FB4F14', secondary: '#002244', coach: 'Sean Payton', stadium: 'Empower Field', dome: false },
  KC:  { name: 'Kansas City Chiefs', abbr: 'KC', city: 'Kansas City', conference: 'AFC', division: 'West', primary: '#E31837', secondary: '#FFB81C', coach: 'Andy Reid', stadium: 'GEHA Field', dome: false },
  LV:  { name: 'Las Vegas Raiders', abbr: 'LV', city: 'Las Vegas', conference: 'AFC', division: 'West', primary: '#000000', secondary: '#A5ACAF', coach: 'Pete Carroll', stadium: 'Allegiant Stadium', dome: true },
  LAC: { name: 'Los Angeles Chargers', abbr: 'LAC', city: 'Los Angeles', conference: 'AFC', division: 'West', primary: '#0080C6', secondary: '#FFC20E', coach: 'Jim Harbaugh', stadium: 'SoFi Stadium', dome: true },

  // NFC East
  DAL: { name: 'Dallas Cowboys', abbr: 'DAL', city: 'Dallas', conference: 'NFC', division: 'East', primary: '#003594', secondary: '#869397', coach: 'Brian Schottenheimer', stadium: 'AT&T Stadium', dome: true },
  NYG: { name: 'New York Giants', abbr: 'NYG', city: 'New York', conference: 'NFC', division: 'East', primary: '#0B2265', secondary: '#A71930', coach: 'Brian Daboll', stadium: 'MetLife Stadium', dome: false },
  PHI: { name: 'Philadelphia Eagles', abbr: 'PHI', city: 'Philadelphia', conference: 'NFC', division: 'East', primary: '#004C54', secondary: '#A5ACAF', coach: 'Nick Sirianni', stadium: 'Lincoln Financial Field', dome: false },
  WSH: { name: 'Washington Commanders', abbr: 'WSH', city: 'Washington', conference: 'NFC', division: 'East', primary: '#5A1414', secondary: '#FFB612', coach: 'Dan Quinn', stadium: 'Northwest Stadium', dome: false },

  // NFC North
  CHI: { name: 'Chicago Bears', abbr: 'CHI', city: 'Chicago', conference: 'NFC', division: 'North', primary: '#0B162A', secondary: '#C83803', coach: 'Ben Johnson', stadium: 'Soldier Field', dome: false },
  DET: { name: 'Detroit Lions', abbr: 'DET', city: 'Detroit', conference: 'NFC', division: 'North', primary: '#0076B6', secondary: '#B0B7BC', coach: 'Dan Campbell', stadium: 'Ford Field', dome: true },
  GB:  { name: 'Green Bay Packers', abbr: 'GB', city: 'Green Bay', conference: 'NFC', division: 'North', primary: '#203731', secondary: '#FFB612', coach: 'Matt LaFleur', stadium: 'Lambeau Field', dome: false },
  MIN: { name: 'Minnesota Vikings', abbr: 'MIN', city: 'Minnesota', conference: 'NFC', division: 'North', primary: '#4F2683', secondary: '#FFC62F', coach: 'Kevin O\'Connell', stadium: 'U.S. Bank Stadium', dome: true },

  // NFC South
  ATL: { name: 'Atlanta Falcons', abbr: 'ATL', city: 'Atlanta', conference: 'NFC', division: 'South', primary: '#A71930', secondary: '#000000', coach: 'Raheem Morris', stadium: 'Mercedes-Benz Stadium', dome: true },
  CAR: { name: 'Carolina Panthers', abbr: 'CAR', city: 'Carolina', conference: 'NFC', division: 'South', primary: '#0085CA', secondary: '#101820', coach: 'Dave Canales', stadium: 'Bank of America Stadium', dome: false },
  NO:  { name: 'New Orleans Saints', abbr: 'NO', city: 'New Orleans', conference: 'NFC', division: 'South', primary: '#D3BC8D', secondary: '#101820', coach: 'Kellen Moore', stadium: 'Caesars Superdome', dome: true },
  TB:  { name: 'Tampa Bay Buccaneers', abbr: 'TB', city: 'Tampa Bay', conference: 'NFC', division: 'South', primary: '#D50A0A', secondary: '#FF7900', coach: 'Todd Bowles', stadium: 'Raymond James Stadium', dome: false },

  // NFC West
  ARI: { name: 'Arizona Cardinals', abbr: 'ARI', city: 'Arizona', conference: 'NFC', division: 'West', primary: '#97233F', secondary: '#000000', coach: 'Jonathan Gannon', stadium: 'State Farm Stadium', dome: true },
  LAR: { name: 'Los Angeles Rams', abbr: 'LAR', city: 'Los Angeles', conference: 'NFC', division: 'West', primary: '#003594', secondary: '#FFA300', coach: 'Sean McVay', stadium: 'SoFi Stadium', dome: true },
  SF:  { name: 'San Francisco 49ers', abbr: 'SF', city: 'San Francisco', conference: 'NFC', division: 'West', primary: '#AA0000', secondary: '#B3995D', coach: 'Kyle Shanahan', stadium: 'Levi\'s Stadium', dome: false },
  SEA: { name: 'Seattle Seahawks', abbr: 'SEA', city: 'Seattle', conference: 'NFC', division: 'West', primary: '#002244', secondary: '#69BE28', coach: 'Mike Macdonald', stadium: 'Lumen Field', dome: false },
};

const DIVISIONS = {
  AFC: {
    East:  ['BUF', 'MIA', 'NE', 'NYJ'],
    North: ['BAL', 'CIN', 'CLE', 'PIT'],
    South: ['HOU', 'IND', 'JAX', 'TEN'],
    West:  ['DEN', 'KC', 'LV', 'LAC'],
  },
  NFC: {
    East:  ['DAL', 'NYG', 'PHI', 'WSH'],
    North: ['CHI', 'DET', 'GB', 'MIN'],
    South: ['ATL', 'CAR', 'NO', 'TB'],
    West:  ['ARI', 'LAR', 'SF', 'SEA'],
  },
};
