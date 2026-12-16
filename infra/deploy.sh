#!/bin/bash
# EC2에서 실행하는 배포 스크립트(SSM Run Command로 부른다).
# 필요한 것: /opt/yakgwa/docker-compose.prod.yml, 인스턴스 역할의 SSM(/yakgwa/*)·ECR 읽기 권한.
# 선택: DATA_URL(덤프 .sql.gz의 서명 URL)을 주면 처음 한 번 데이터를 복원한다.
set -euo pipefail
cd /opt/yakgwa
REGION=ap-southeast-2
ECR=476564946721.dkr.ecr.${REGION}.amazonaws.com

# 값 파일: SSM에서 매번 새로 만든다(저장소·이미지에 값이 없다).
aws ssm get-parameters-by-path --region $REGION --path /yakgwa --with-decryption \
  --query 'Parameters[].[Name,Value]' --output text \
  | awk -F'\t' '{n=$1; sub("^/yakgwa/","",n); print n"="$2}' > prod.vars
echo "ECR=$ECR" >> prod.vars
chmod 600 prod.vars

dc() { docker compose --env-file prod.vars -f docker-compose.prod.yml "$@"; }

aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ECR >/dev/null
dc pull
dc up -d mysql
until [ "$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q mysql)")" = healthy ]; do sleep 3; done

# 마이그레이션이 실패하면(set -e) 코드 교체까지 가지 않는다.
dc run --rm --no-deps be ./node_modules/.bin/prisma migrate deploy

if [ -n "${DATA_URL:-}" ]; then
  curl -fsS "$DATA_URL" -o data.sql.gz
  ( echo 'SET FOREIGN_KEY_CHECKS=0;'; gunzip -c data.sql.gz ) \
    | dc exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" --default-character-set=utf8mb4 yakgwa'
  rm -f data.sql.gz
fi

dc up -d
dc ps
