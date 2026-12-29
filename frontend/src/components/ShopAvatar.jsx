import { useEffect, useState } from "react";
import { resolvePublicAssetUrl, safeImageUrl } from "../api";

export default function ShopAvatar({ name, logoUrl }) {
  const [failed, setFailed] = useState(false);
  const safeSrc = safeImageUrl(resolvePublicAssetUrl(logoUrl));

  useEffect(() => {
    setFailed(false);
  }, [safeSrc]);

  return (
    <div className="avatar">
      {safeSrc && !failed ? (
        <img src={safeSrc} alt="" onError={() => setFailed(true)} />
      ) : (
        <span aria-hidden="true">{name?.[0] || "?"}</span>
      )}
    </div>
  );
}
