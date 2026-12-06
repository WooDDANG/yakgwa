import Icon from "../Icon/Icon";

type ProductImageProps = {
  /** 제품 사진 URL. 없으면 알약 아이콘으로 대신한다. */
  imageUrl: string | null | undefined;
  alt: string;
  className?: string;
};

const baseClassName =
  "size-12 shrink-0 rounded-[13px] border border-solid border-border bg-soft";

function ProductImage({ imageUrl, alt, className = "" }: ProductImageProps) {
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
