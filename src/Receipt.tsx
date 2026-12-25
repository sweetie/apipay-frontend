export function Receipt() {
  return (
    <svg className="art" viewBox="0 0 530 400" aria-hidden="true">
      <defs>
        <linearGradient id="paper" x2=".85" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor="#dcdfff" />
        </linearGradient>
        <linearGradient id="card" x2="1" y2="1">
          <stop stopColor="#a79bff" />
          <stop offset=".6" stopColor="#7c66fc" />
          <stop offset="1" stopColor="#4735ce" />
        </linearGradient>
        <linearGradient id="seal" x2=".6" y2="1">
          <stop stopColor="#8effe2" />
          <stop offset="1" stopColor="#1bcca7" />
        </linearGradient>
        <filter id="shadow" x="-60%" y="-60%" width="230%" height="240%">
          <feDropShadow
            dx="1"
            dy="16"
            stdDeviation="15"
            floodColor="#201188"
            floodOpacity=".44"
          />
        </filter>
      </defs>
      <g
        fill="none"
        stroke="#d8d7ff"
        opacity=".34"
        transform="rotate(-22 265 200)"
      >
        <ellipse cx="265" cy="200" rx="262" ry="107" />
        <ellipse cx="265" cy="200" rx="237" ry="162" strokeDasharray="3 8" />
      </g>
      <g transform="translate(85 155) rotate(-17)" filter="url(#shadow)">
        <rect
          width="279"
          height="177"
          rx="20"
          fill="url(#card)"
          stroke="#bdb2ff"
          strokeWidth="2"
        />
        <rect x="23" y="37" width="43" height="33" rx="7" fill="#ffdf9f" />
        <path
          d="M23 49H36V37M52 70V57H66M23 59H37V70M52 37V48H66"
          stroke="#d8a575"
          fill="none"
          strokeWidth="2"
        />
        {[0, 1, 2, 3].map((x) => (
          <circle key={x} cx={27 + x * 14} cy="106" r="4" fill="white" />
        ))}
        <rect x="23" y="134" width="76" height="7" rx="3" fill="#c6bbff" />
      </g>
      <g transform="translate(208 38) rotate(10)" filter="url(#shadow)">
        <path
          d="M0 22Q0 0 22 0H176Q198 0 198 22V267L181 255L165 267L148 255L132 267L115 255L99 267L82 255L66 267L49 255L33 267L16 255L0 267Z"
          fill="url(#paper)"
          stroke="white"
          strokeWidth="2"
        />
        <path
          d="M28 60V30L45 50L62 30V60"
          stroke="#6350e9"
          strokeWidth="9"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M95 37H167M123 53H167M30 104H101M148 104H168M30 130H89M148 130H168M30 156H110M148 156H168"
          stroke="#b8bce9"
          strokeLinecap="round"
          strokeWidth="9"
        />
        <path
          d="M25 80H173M25 182H173"
          stroke="#c5c8ea"
          strokeWidth="2"
          strokeDasharray="5 5"
        />
        <rect x="26" y="202" width="80" height="14" rx="7" fill="#6552ec" />
      </g>
      <g filter="url(#shadow)">
        <circle cx="363" cy="273" r="65" fill="#c0fff0" />
        <circle
          cx="363"
          cy="270"
          r="61"
          fill="url(#seal)"
          stroke="#ebfffa"
          strokeWidth="4"
        />
        <path
          d="M336 269L356 289L392 251"
          stroke="white"
          strokeWidth="14"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </g>
      <path
        fill="#fff"
        d="M103 60Q106 79 124 81Q106 83 103 102Q100 83 82 81Q100 79 103 60M450 141Q453 155 466 157Q453 159 450 173Q447 159 434 157Q447 155 450 141M173 327L177 337L187 341L177 345L173 355L169 345L159 341L169 337Z"
      />
      <circle cx="455" cy="73" r="8" fill="#7af2d7" />
      <circle cx="70" cy="289" r="6" fill="#b9adff" />
    </svg>
  );
}
