import Icon from "../Icon/Icon";

type ProductImageProps = {
  /** 제품 사진 URL. 없으면 알약 아이콘으로 대신한다. */
  imageUrl: string | null | undefined;
  alt: string;
  /** 크기·여백 클래스. 기본은 48px 정사각형이다. */
  className?: string;
};

const baseClassName =
  "shrink-0 rounded-[13px] border border-solid border-border bg-soft";

function ProductImage({
  imageUrl,
  alt,
  className = "size-12",
}: ProductImageProps) {
  if (imageUrl) {
    return (
      <img
        className={`${baseClassName} object-cover ${className}`}
        src={imageUrl}
        alt={alt}
      />
    );
  }

  return (
    <span
      className={`${baseClassName} grid place-items-center ${className}`}
      role="img"
      aria-label="제품 사진 없음"
    >
      <Icon name="pill" size={26} />
    </span>
  );
}

export default ProductImage;
