# ML service image. BUILD CONTEXT = REPOSITORY ROOT (see docker-compose.yml):
#   docker build -f complaint-routing-system/ml/Dockerfile ..
# The image contains the unchanged ML code (src/) and the existing artifact
# (models/primary/) read from their real locations; nothing is moved on disk.

FROM python:3.13-slim

WORKDIR /app

# ML dependency pins are the repository's own requirements.txt; the web layer
# for the service is listed separately in ml/requirements.txt.
COPY requirements.txt ./requirements.txt
COPY complaint-routing-system/ml/requirements.txt ./ml-requirements.txt
RUN pip install --no-cache-dir -r requirements.txt -r ml-requirements.txt

COPY src ./src
COPY models/primary/complaint_pipeline.joblib models/primary/model_metadata.json ./models/primary/
COPY complaint-routing-system/ml ./ml

ENV PYTHONPATH=/app/src:/app \
    MODEL_PATH=/app/models/primary/complaint_pipeline.joblib \
    METADATA_PATH=/app/models/primary/model_metadata.json \
    ML_SERVICE_PORT=8000

EXPOSE 8000

# Structure phase: the app exposes /health only. The prediction route is added
# in roadmap step 1 and wraps predict.ComplaintRouter without changes.
CMD ["python", "-m", "uvicorn", "ml.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
